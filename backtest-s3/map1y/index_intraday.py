"""map1y - index big days (|move| >= 1%, last year): WHEN the move happened (1-min index) and what a CALL/PUT bought at 09:15
or 09:30 was worth at the close. Entry = Dhan rolling-ATM 1-min open at that minute (strike fixed then); exit = NSE/BSE F&O
bhavcopy CLOSE of that same contract (nearest expiry). Side = the move's side is HINDSIGHT; BOTH = CE+PE (no direction).
  python backtest-s3/map1y/index_intraday.py"""
import datetime as dt, gzip, json, os, sys
import pandas as pd
sys.path.insert(0, os.path.dirname(__file__))
import build as B
D = B.D; IST = dt.timedelta(hours=5, minutes=30)
def load(f):
    try: return json.loads(gzip.decompress(open(f, 'rb').read()))
    except Exception: return None
def bars(j, day):
    if not j or not j.get('bars'): return None
    ix = [i for i, t in enumerate(j['t']) if (dt.datetime.utcfromtimestamp(t) + IST).date().isoformat() == day]
    return {k: [j[k][i] for i in ix] for k in ('t', 'o', 'h', 'l', 'c', 'strike') if j.get(k)} if ix else None
def hm(t): return (dt.datetime.utcfromtimestamp(t) + IST).strftime('%H:%M')
_day = {}
def close_of(day, sym, k, typ):
    if day not in _day: _day[day] = B.load_day(day)
    x = _day[day]; x = x[(x.TckrSymb == sym) & (x.StrkPric == float(k)) & (x.OptnTp == typ) & (x.XpryDt >= day)]
    if x.empty: return None
    return float(x[x.XpryDt == x.XpryDt.min()].ClsPric.iloc[0])
def main():
    R = pd.read_parquet(os.path.join(D, 'daily.parquet')).set_index(['symbol', 'day'])
    rows = []
    for j in json.load(open(os.path.join(D, 'dhan-index-jobs.json'))):
        sym, T = j['sym'], j['T']; d = os.path.join(D, 'dhan', sym, T)
        ib = bars(load(os.path.join(d, 'IDX.json.gz')), T)
        if not ib: continue
        r = R.loc[(sym, T)]; prev = r.uPrev; up = j['uPct'] > 0; sg = 1 if up else -1
        half = prev * (1 + j['uPct'] / 200)
        hi = next((i for i in range(len(ib['t'])) if (ib['h'][i] >= half if up else ib['l'][i] <= half)), None)
        rec = {'symbol': sym, 'date': T, 'uPct': j['uPct'], 'gapPct': round((ib['o'][0] / prev - 1) * 100, 2), 'halfMoveIST': hm(ib['t'][hi]) if hi is not None else None}
        i30 = next((i for i, t in enumerate(ib['t']) if hm(t) >= '09:30'), None)
        rec['moveDoneBy0930Pct'] = round((ib['c'][i30 - 1] / prev - 1) * 100 * sg / abs(j['uPct']) * 100) if i30 else None
        for at in ('09:15', '09:30'):
            val = {}
            for typ in ('CE', 'PE'):
                ob = bars(load(os.path.join(d, f'{typ}.json.gz')), T)
                k = next((i for i, t in enumerate(ob['t']) if hm(t) >= at), None) if ob else None
                if k is None: val[typ] = None; continue
                c = close_of(T, sym, ob['strike'][k], typ); val[typ] = (ob['o'][k], c)
            ce, pe = val.get('CE'), val.get('PE'); side = ce if up else pe
            rec[f'side{at}'] = round((side[1] / side[0] - 1) * 100, 1) if side and side[1] is not None and side[0] else None
            rec[f'both{at}'] = round(((ce[1] + pe[1]) / (ce[0] + pe[0]) - 1) * 100, 1) if ce and pe and ce[1] is not None and pe[1] is not None else None
        rows.append(rec)
    O = pd.DataFrame(rows); O.to_csv(os.path.join(D, 'index_intraday.csv'), index=False)
    g = O.groupby('symbol').agg(days=('date', 'size'), gap=('gapPct', lambda s: s.abs().median()), half0930=('halfMoveIST', lambda s: round(100 * (s <= '09:30').mean())),
                                side915=('side09:15', 'median'), side930=('side09:30', 'median'), both915=('both09:15', 'median'), both930=('both09:30', 'median'))
    print(g.round(1).to_string()); print('ALL', len(O), O[['side09:15', 'side09:30', 'both09:15', 'both09:30']].median().round(1).to_dict(), 'half<=09:30', round(100 * (O.halfMoveIST <= '09:30').mean()))
if __name__ == '__main__': main()
