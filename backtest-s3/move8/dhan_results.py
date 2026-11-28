"""move8 - what an alert could have caught after each >= 8% event, from the Dhan 1-min data (stock + rolling ATM CE/PE)
and NSE F&O bhavcopy closes (to hold ONE fixed contract after entry). Offline. Descriptive, not a strategy.

Alert time (no look-ahead on WHEN):
  news BEFORE the open  -> alert at 09:15, entry = first 1-min bar open of T
  news DURING session   -> alert at the first full minute after the filing time, entry = that bar's open
  (set 'all' without a news time -> 09:15)
Direction: the true move direction is only known afterwards. So option results are shown two ways:
  SIDE  = the option on the side the stock actually moved (HINDSIGHT, an upper bound)
  BOTH  = buy ATM CE + ATM PE at the alert (no direction needed)
Stock 'remaining' = close-of-day (and T+1..T+5 closes) vs the alert price, signed in the move direction.
Option exits = NSE bhavcopy CLOSE of the SAME contract (strike + expiry fixed at entry); after expiry -> last available.
  python backtest-s3/move8/dhan_results.py --set news|all
"""
import datetime as dt, glob, gzip, json, math, os, sys, zipfile
import numpy as np, pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'move8')
SET = sys.argv[sys.argv.index('--set') + 1] if '--set' in sys.argv else 'news'
IST = dt.timedelta(hours=5, minutes=30)
def ist(ts): return dt.datetime.utcfromtimestamp(ts) + IST
def load(f):
    try: return json.loads(gzip.decompress(open(f, 'rb').read()))
    except Exception: return None
def day_bars(j, day):
    if not j or not j.get('bars'): return None
    idx = [i for i, t in enumerate(j['t']) if ist(t).date().isoformat() == day]
    if not idx: return None
    return {k: [j[k][i] for i in idx] for k in ('t', 'o', 'h', 'l', 'c') if j.get(k)} | ({'strike': [j['strike'][i] for i in idx]} if j.get('strike') else {})

_bhav = {}
def bhav(day):
    if day in _bhav: return _bhav[day]
    d = dt.date.fromisoformat(day); out = None
    cands = [os.path.join(ROOT, 'data-s3', 'lake', 'raw', 'fo', str(d.year), f"fo{d:%d}{d.strftime('%b').upper()}{d.year}bhav.csv.zip"),
             os.path.join(ROOT, 'data-s3', 'lake', 'raw', 'fo', str(d.year), f"BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"),
             os.path.join(ROOT, 'data-s3', 'bigmove12', 'raw', 'fo', f"BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"),
             os.path.join(ROOT, 'data-s3', 'e13-store-v2', 'bhav', f"BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip")]
    for p in cands:
        if not os.path.exists(p): continue
        z = zipfile.ZipFile(p); f = pd.read_csv(z.open(z.namelist()[0]), low_memory=False)
        if 'INSTRUMENT' in f.columns:
            f = f[f.INSTRUMENT.str.strip() == 'OPTSTK']
            out = pd.DataFrame({'sym': f.SYMBOL.str.strip(), 'exp': pd.to_datetime(f.EXPIRY_DT.str.strip(), format='%d-%b-%Y').dt.strftime('%Y-%m-%d'),
                                'k': f.STRIKE_PR.astype(float), 'typ': f.OPTION_TYP.str.strip(), 'close': f.CLOSE.astype(float), 'contracts': f.CONTRACTS})
        else:
            f = f[f.FinInstrmTp == 'STO']
            out = pd.DataFrame({'sym': f.TckrSymb, 'exp': f.XpryDt, 'k': f.StrkPric.astype(float), 'typ': f.OptnTp, 'close': f.ClsPric.astype(float), 'contracts': f.TtlTradgVol})
        break
    _bhav[day] = out
    return out
def contract_close(sym, day, k, typ, exp):
    b = bhav(day)
    if b is None: return None, 'NSE FO bhav ફાઇલ નથી'
    r = b[(b.sym == sym) & (b.k == float(k)) & (b.typ == typ) & (b.exp == exp)]
    if r.empty: return None, 'contract બંધ/expire'
    return float(r.close.iloc[0]), None
def nearest_exp(sym, day, k, typ):
    b = bhav(day)
    if b is None: return None
    r = b[(b.sym == sym) & (b.k == float(k)) & (b.typ == typ) & (b.exp >= day)]
    return None if r.empty else min(r.exp)

def main():
    jobs = json.load(open(os.path.join(D, f'dhan-jobs-{SET}.json')))
    news = {}
    if SET == 'news' or os.path.exists(os.path.join(D, 'news8_table.csv')):
        T = pd.read_csv(os.path.join(D, 'news8_table.csv'), encoding='utf-8-sig')
        for r in T.itertuples(index=False): news[(r[2], r[0])] = (r[6], r[7], r[8], r[9])   # time, when, type, text
    rows = []
    for j in jobs:
        sym, T = j['sym'], j['T']; d = os.path.join(D, 'dhan', sym, T)
        eq = load(os.path.join(d, 'EQ.json.gz'))
        rec = {'symbol': sym, 'date': T, 'movePct': j['movePct'], 'status': 'OK'}
        n = news.get((sym, T)); rec.update({'newsIST': n[0] if n else None, 'newsWhen': n[1] if n else None, 'newsType': n[2] if n else None, 'news': n[3] if n else None})
        b0 = day_bars(eq, T); bp = day_bars(eq, j['prev'])
        if not b0 or not bp: rec['status'] = 'Dhan 1-min શેર ડેટા નથી'; rows.append(rec); continue
        prev_close = bp['c'][-1]; up = j['movePct'] > 0; sg = 1 if up else -1
        times = [ist(t) for t in b0['t']]
        # alert minute
        alert_i = 0
        if n and n[1] == 'સત્ર દરમિયાન':
            nt = dt.datetime.strptime(n[0][:16], '%Y-%m-%d %H:%M')
            alert_i = next((i for i, t in enumerate(times) if t >= nt + dt.timedelta(minutes=1)), None)
            if alert_i is None: rec['status'] = 'સમાચાર પછી બજારનો સમય બાકી નહોતો'; rows.append(rec); continue
        alert_px = b0['o'][alert_i]; rec['alertIST'] = times[alert_i].strftime('%H:%M')
        rec['gapPct'] = round((b0['o'][0] / prev_close - 1) * 100, 2)
        rec['moveDoneAtAlertPct'] = round((alert_px / prev_close - 1) * 100 * sg, 2)   # part of the day move already done
        day_ret = (b0['c'][-1] / prev_close - 1) * 100
        half = prev_close * (1 + day_ret / 200)
        hi = next((i for i in range(len(times)) if (b0['h'][i] >= half if up else b0['l'][i] <= half)), None)
        rec['halfMoveIST'] = times[hi].strftime('%H:%M') if hi is not None else None
        ext = max(b0['h'][alert_i:]) if up else min(b0['l'][alert_i:])
        rec['bestAfterAlertPct'] = round((ext / alert_px - 1) * 100 * sg, 2)
        rec['remainCloseTPct'] = round((b0['c'][-1] / alert_px - 1) * 100 * sg, 2)
        for k, day in enumerate(j['after'][:5], 1):
            bk = day_bars(eq, day)
            rec[f'remainT{k}Pct'] = round((bk['c'][-1] / alert_px - 1) * 100 * sg, 2) if bk else None
        # options: entry from the rolling ATM bar at the alert minute, then hold that fixed contract (bhav closes)
        opt = {}
        for typ in ('CE', 'PE'):
            ob = day_bars(load(os.path.join(d, f'{typ}_{T}.json.gz')), T)
            if not ob: opt[typ] = None; continue
            oi = next((i for i, t in enumerate(ob['t']) if ist(t) >= times[alert_i]), None)
            if oi is None: opt[typ] = None; continue
            k_, px = ob['strike'][oi], ob['o'][oi]
            exp = nearest_exp(sym, T, k_, typ)
            exits = {}
            for lab, day in [('T', T)] + [(f'T{i}', x) for i, x in enumerate(j['after'][:5], 1)]:
                c, why = contract_close(sym, day, k_, typ, exp) if exp else (None, 'expiry મળી નહીં')
                exits[lab] = c
            opt[typ] = {'strike': k_, 'entry': px, 'exp': exp, **exits}
        side = 'CE' if up else 'PE'
        def ret(o, lab): return None if (not o or not o.get(lab) or not o['entry']) else round((o[lab] / o['entry'] - 1) * 100, 1)
        so = opt.get(side)
        rec.update({'optSide': side, 'optStrike': so['strike'] if so else None, 'optExpiry': so['exp'] if so else None, 'optEntry': so['entry'] if so else None})
        for lab in ['T', 'T1', 'T3', 'T5']:
            rec[f'sideRet{lab}'] = ret(so, lab)
            ce, pe = opt.get('CE'), opt.get('PE')
            if ce and pe and ce.get(lab) and pe.get(lab) and ce['entry'] and pe['entry']:
                rec[f'bothRet{lab}'] = round(((ce[lab] + pe[lab]) / (ce['entry'] + pe['entry']) - 1) * 100, 1)
            else: rec[f'bothRet{lab}'] = None
        rows.append(rec)
    O = pd.DataFrame(rows); O.to_csv(os.path.join(D, f'dhan_results_{SET}.csv'), index=False, encoding='utf-8-sig')
    ok = O[O.status == 'OK']
    med = lambda c: None if c not in ok or ok[c].dropna().empty else round(float(ok[c].dropna().median()), 2)
    pos = lambda c: None if c not in ok or ok[c].dropna().empty else round(100 * float((ok[c].dropna() > 0).mean()), 1)
    S = {'set': SET, 'events': len(O), 'ok': len(ok), 'status': O.status.value_counts().to_dict(),
         'alertAt0915': int((ok.alertIST == '09:15').sum()), 'medianGap': med('gapPct'), 'medianDoneAtAlert': med('moveDoneAtAlertPct'),
         'medianBestAfterAlert': med('bestAfterAlertPct'), 'medianRemainCloseT': med('remainCloseTPct'), 'pctRemainCloseTPositive': pos('remainCloseTPct'),
         **{f'median{c}': med(c) for c in ['remainT1Pct', 'remainT3Pct', 'remainT5Pct', 'sideRetT', 'sideRetT1', 'sideRetT3', 'sideRetT5', 'bothRetT', 'bothRetT1', 'bothRetT3', 'bothRetT5']},
         **{f'pctPos_{c}': pos(c) for c in ['sideRetT', 'sideRetT5', 'bothRetT', 'bothRetT1', 'bothRetT5']},
         'halfMoveBy0930Pct': round(100 * float((ok.halfMoveIST.dropna() <= '09:30').mean()), 1) if ok.halfMoveIST.notna().any() else None}
    json.dump(S, open(os.path.join(D, f'dhan_results_{SET}.json'), 'w', encoding='utf8'), indent=1, ensure_ascii=False)
    print(json.dumps(S, ensure_ascii=False, indent=1))
if __name__ == '__main__': main()
