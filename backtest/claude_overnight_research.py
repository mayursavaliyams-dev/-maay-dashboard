"""
Overnight research (Claude, 2026-11-15): does an "unusual day" filter or a breakout rule give an edge
where the plain 9/21 EMA + Supertrend pullback did not?

Data: bt-data/ema-st-12m/*.json.gz — 20 F&O stocks, 1-minute Dhan bars, 2025-11-14 .. 2026-11-13.
No look-ahead: every filter uses only bars that have CLOSED; entries fill at the NEXT bar open + 1 tick.
Costs: 0.03% per side + 1 tick slippage per side. Sizing: 1% risk of 100,000 per trade. Intraday only, flat by 15:10.

Tests
  E1  EMA pullback (combined EMA + Supertrend, SL/2R/15:10 exits) on 15m entries — ALL days         (re-run baseline)
  E2  same, only on UNUSUAL days: RVOL30 >= 2  (09:15-09:45 volume vs its 20-day average)
  E3  same, only on GAP days: |open gap| >= 1%
  E4  same, only on days with RVOL30 >= 2 OR gap >= 1%
  B1  20-day breakout: 15m close above the highest high of the last 20 sessions (below lowest low for shorts),
      trend side of EMA200 vs EMA500 on 15m, stop 2 x ATR14(15m), target 2R            — ALL days
  B2  B1 only on UNUSUAL days (RVOL30 >= 2 or gap >= 1%)
  O1  Opening-range breakout: 5m close beyond the 09:15-09:30 range after 09:30, EMA200 vs EMA500 (15m) side,
      stop = other side of the range (capped 2 x ATR), target 2R                       — ALL days
  O2  O1 only on UNUSUAL days
Event filters from NSE filings are NOT tested: filing history on disk starts 2026-10-28, too short for 12 months.

Usage: python3 claude_overnight_research.py <data_dir> <out_dir> [split YYYY-MM-DD] [tests e.g. E1,E2,...]
"""
import sys, os, glob, gzip, json, math
import numpy as np, pandas as pd

CAP, RISK, COST, TICK = 100000.0, 0.01, 0.0003, 0.05
T_START, T_END, T_CLOSE = 9*60+30, 14*60+30, 15*60+10

def load(d):
    fr = {}
    for f in sorted(glob.glob(os.path.join(d, '*.json.gz'))):
        s = os.path.basename(f).split('__')[0].replace('.json.gz', '')
        rows = json.load(gzip.open(f)); rows = rows['rows'] if isinstance(rows, dict) else rows
        df = pd.DataFrame(rows, columns=['ts','open','high','low','close','volume']).drop_duplicates('ts').sort_values('ts')
        df.index = pd.to_datetime(df['ts'], unit='ms', utc=True).dt.tz_convert('Asia/Kolkata')
        fr[s] = df[['open','high','low','close','volume']].astype(float)
    return fr

def resample(df, rule):
    g = df.resample(rule, label='right', closed='left', origin='start_day', offset='9h15min')
    return pd.DataFrame({'open': g['open'].first(), 'high': g['high'].max(), 'low': g['low'].min(),
                         'close': g['close'].last(), 'volume': g['volume'].sum()}).dropna()

ema = lambda s, n: s.ewm(span=n, adjust=False).mean()

def atr(b, n=14):
    pc = b['close'].shift(1)
    tr = pd.concat([b['high'] - b['low'], (b['high'] - pc).abs(), (b['low'] - pc).abs()], axis=1).max(axis=1)
    return tr.ewm(alpha=1/n, adjust=False).mean()

def supertrend(df, n=10, m=3.0):
    h, l, c = df['high'].values, df['low'].values, df['close'].values
    a = atr(df, n).values
    hl2 = (h + l) / 2; ub = hl2 + m*a; lb = hl2 - m*a
    fu, fl = ub.copy(), lb.copy(); d = np.ones(len(c)); line = np.zeros(len(c))
    for i in range(1, len(c)):
        fu[i] = ub[i] if (ub[i] < fu[i-1] or c[i-1] > fu[i-1]) else fu[i-1]
        fl[i] = lb[i] if (lb[i] > fl[i-1] or c[i-1] < fl[i-1]) else fl[i-1]
        d[i] = -1 if (d[i-1] == 1 and c[i] < fl[i]) else (1 if (d[i-1] == -1 and c[i] > fu[i]) else d[i-1])
        line[i] = fl[i] if d[i] == 1 else fu[i]
    return pd.Series(line, df.index), pd.Series(d, df.index)

def day_features(df1):
    """Per-day facts known by 09:45: RVOL30, gap %, 20-session high/low (previous days only)."""
    d = df1.copy(); d['day'] = d.index.date; d['mins'] = d.index.hour*60 + d.index.minute
    first = d[(d['mins'] >= 9*60+15) & (d['mins'] < 9*60+45)].groupby('day')['volume'].sum()
    daily = d.groupby('day').agg(o=('open','first'), h=('high','max'), l=('low','min'), c=('close','last'))
    f = pd.DataFrame(index=daily.index)
    f['v30'] = first.reindex(daily.index)
    f['rvol'] = f['v30'] / f['v30'].shift(1).rolling(20, min_periods=10).mean()
    f['gap'] = (daily['o'] / daily['c'].shift(1) - 1) * 100
    f['hi20'] = daily['h'].shift(1).rolling(20).max()
    f['lo20'] = daily['l'].shift(1).rolling(20).min()
    f['unusual'] = (f['rvol'] >= 2) | (f['gap'].abs() >= 1)
    return f

def sim(sym, b, sig_long, sig_short, sl_long, sl_short, allowed_day, no_entry_before=T_START, max_day=3, early_exit=None):
    """Generic intraday simulator on bars b (index = bar END). Entry next bar open. SL first if both hit."""
    o, h, l, c = (b[k].values for k in ('open','high','low','close'))
    mins = (b.index.hour*60 + b.index.minute).values; days = b.index.date; idx = b.index
    n, i, out, per = len(c), 0, [], {}
    while i < n - 1:
        sg = 1 if sig_long[i] else (-1 if sig_short[i] else 0)
        if not sg or not (no_entry_before <= mins[i] <= T_END) or days[i+1] != days[i] or not allowed_day.get(days[i], False) or per.get(days[i], 0) >= max_day:
            i += 1; continue
        e = o[i+1] + sg * TICK
        sl = sl_long[i] if sg == 1 else sl_short[i]
        if not np.isfinite(sl) or (sg == 1 and sl >= e) or (sg == -1 and sl <= e): i += 1; continue
        r = abs(e - sl)
        if r < e * 0.0005: i += 1; continue
        tp = e + sg * 2 * r; qty = math.floor(CAP * RISK / r)
        if qty < 1: i += 1; continue
        per[days[i]] = per.get(days[i], 0) + 1
        j, ex, why = i + 1, None, None
        while j < n:
            if days[j] != days[i]: ex, why, j = c[j-1], 'EOD', j - 1; break
            if (l[j] <= sl) if sg == 1 else (h[j] >= sl): ex, why = sl, 'SL'; break
            if (h[j] >= tp) if sg == 1 else (l[j] <= tp): ex, why = tp, 'TARGET_2R'; break
            if mins[j] >= T_CLOSE: ex, why = c[j], 'EOD'; break
            if early_exit is not None and early_exit(j, sg): ex, why = c[j], 'EARLY'; break
            j += 1
        if ex is None: ex, why, j = c[n-1], 'EOD', n - 1
        ex -= sg * TICK
        gross = sg * (ex - e) * qty; cost = COST * (e + ex) * qty
        out.append(dict(sym=sym, side='CALL' if sg == 1 else 'PUT', day=str(days[i]), entry_time=str(idx[i+1]), entry=round(e, 2),
                        sl=round(sl, 2), exit=round(ex, 2), qty=qty, reason=why, pnl=round(gross - cost, 2),
                        R=round((gross - cost) / (r * qty), 3), grossR=round(gross / (r * qty), 3)))
        i = j + 1
    return out

def prep_ema(df1, tfs=('15min', '30min', '60min')):
    b, b2, b3 = (resample(df1, t) for t in tfs)
    for x in (b, b2, b3):
        x['ef'], x['es'] = ema(x['close'], 9), ema(x['close'], 21); x['st'], x['sd'] = supertrend(x)
    b['vavg'] = b['volume'].rolling(20).mean().shift(1)
    b['lo3'], b['hi3'] = b['low'].rolling(3).min(), b['high'].rolling(3).max()
    for nm, x in (('2', b2), ('3', b3)):
        b = pd.merge_asof(b.sort_index(), x[['ef','es','sd']].rename(columns=lambda k: k + nm).sort_index(), left_index=True, right_index=True)
    return b.dropna(subset=['ef3', 'vavg', 'lo3'])

def ema_tests(sym, df1, feat):
    b = prep_ema(df1)
    up = (b.ef > b.es) & (b.ef2 > b.es2) & (b.ef3 > b.es3) & (b.sd == 1) & (b.sd2 == 1) & (b.sd3 == 1)
    dn = (b.ef < b.es) & (b.ef2 < b.es2) & (b.ef3 < b.es3) & (b.sd == -1) & (b.sd2 == -1) & (b.sd3 == -1)
    vol = b.volume > 1.2 * b.vavg
    L = (up & (b.low <= b.ef) & (b.close > b.ef) & (b.close > b.open) & vol).values
    S = (dn & (b.high >= b.ef) & (b.close < b.ef) & (b.close < b.open) & vol).values
    stl = np.where(b.sd.values == 1, np.fmax(b.st.values, b.lo3.values), b.lo3.values)
    sts = np.where(b.sd.values == -1, np.fmin(b.st.values, b.hi3.values), b.hi3.values)
    allday = {d: True for d in feat.index}
    rv = {d: bool(v) for d, v in (feat['rvol'] >= 2).items()}
    gp = {d: bool(v) for d, v in (feat['gap'].abs() >= 1).items()}
    un = {d: bool(v) for d, v in feat['unusual'].items()}
    res = {}
    for name, allowed, start in (('E1', allday, T_START), ('E2', rv, 9*60+45), ('E3', gp, T_START), ('E4', un, 9*60+45)):
        res[name] = sim(sym, b, L, S, stl, sts, allowed, start)
    return res

def breakout_tests(sym, df1, feat):
    b = resample(df1, '15min'); b['e200'], b['e500'] = ema(b['close'], 200), ema(b['close'], 500); b['atr'] = atr(b)
    b['day'] = b.index.date
    b = b.join(feat[['hi20', 'lo20']], on='day')
    pc = b['close'].shift(1)
    L = ((b.close > b.hi20) & (pc <= b.hi20) & (b.e200 > b.e500)).values
    S = ((b.close < b.lo20) & (pc >= b.lo20) & (b.e200 < b.e500)).values
    stl = (b.close - 2 * b.atr).values; sts = (b.close + 2 * b.atr).values
    warm = np.arange(len(b)) >= 1500
    L &= warm; S &= warm
    allday = {d: True for d in feat.index}; un = {d: bool(v) for d, v in feat['unusual'].items()}
    return {'B1': sim(sym, b, L, S, stl, sts, allday, T_START, 1), 'B2': sim(sym, b, L, S, stl, sts, un, 9*60+45, 1)}

def orb_tests(sym, df1, feat):
    b = resample(df1, '5min'); b15 = resample(df1, '15min')
    b15['e200'], b15['e500'] = ema(b15['close'], 200), ema(b15['close'], 500); b15['atr'] = atr(b15)
    b15['ok'] = np.arange(len(b15)) >= 1500
    b = pd.merge_asof(b.sort_index(), b15[['e200', 'e500', 'atr', 'ok']].sort_index(), left_index=True, right_index=True)
    b['day'] = b.index.date; b['mins'] = b.index.hour*60 + b.index.minute
    rng = b[b.mins <= 9*60+30].groupby('day').agg(orh=('high', 'max'), orl=('low', 'min'))   # bars ending 09:20..09:30
    b = b.join(rng, on='day')
    after = b.mins > 9*60+30
    L = (after & (b.close > b.orh) & (b.close.shift(1) <= b.orh) & (b.e200 > b.e500) & b.ok.astype(bool)).values
    S = (after & (b.close < b.orl) & (b.close.shift(1) >= b.orl) & (b.e200 < b.e500) & b.ok.astype(bool)).values
    stl = np.fmax(b.orl.values, (b.close - 2 * b.atr).values); sts = np.fmin(b.orh.values, (b.close + 2 * b.atr).values)
    allday = {d: True for d in feat.index}; un = {d: bool(v) for d, v in feat['unusual'].items()}
    return {'O1': sim(sym, b, L, S, stl, sts, allday, 9*60+35, 1), 'O2': sim(sym, b, L, S, stl, sts, un, 9*60+45, 1)}

def stats(t, col='R'):
    if t.empty: return dict(trades=0)
    w, ls = t[t[col] > 0], t[t[col] <= 0]
    eq = t.sort_values('entry_time')[col].cumsum(); dd = (eq - eq.cummax()).min()
    pf = w[col].sum() / -ls[col].sum() if len(ls) and ls[col].sum() < 0 else float('inf')
    return dict(trades=len(t), win_rate=round(100 * len(w) / len(t), 1), avg_win_R=round(w[col].mean(), 2) if len(w) else 0,
                avg_loss_R=round(ls[col].mean(), 2) if len(ls) else 0, PF=round(pf, 2), net_R=round(t[col].sum(), 1),
                exp_R=round(t[col].mean(), 3), maxDD_R=round(dd, 1))

def main():
    data, out = sys.argv[1], sys.argv[2]; os.makedirs(out, exist_ok=True)
    split = sys.argv[3] if len(sys.argv) > 3 else '2026-07-14'
    want = set(sys.argv[4].split(',')) if len(sys.argv) > 4 else None
    fr = load(data); allt = []
    for s, df1 in fr.items():
        feat = day_features(df1)
        groups = []
        if not want or want & {'E1', 'E2', 'E3', 'E4'}: groups.append(ema_tests(s, df1, feat))
        if not want or want & {'B1', 'B2'}: groups.append(breakout_tests(s, df1, feat))
        if not want or want & {'O1', 'O2'}: groups.append(orb_tests(s, df1, feat))
        for g in groups:
            for k, v in g.items():
                if want and k not in want: continue
                for t in v: t['test'] = k; allt.append(t)
        print('done', s, flush=True)
    T = pd.DataFrame(allt); T.to_csv(os.path.join(out, 'trades.csv'), index=False)
    rows = []
    for k, g in T.groupby('test'):
        rows.append(dict(test=k, period='ALL', **stats(g)))
        rows.append(dict(test=k, period=f'before {split}', **stats(g[g.day < split])))
        rows.append(dict(test=k, period=f'from {split}', **stats(g[g.day >= split])))
        rows.append(dict(test=k, period='ALL gross (no cost)', **stats(g, 'grossR')))
        for sd, gg in g.groupby('side'): rows.append(dict(test=k, period=f'ALL {sd}', **stats(gg)))
    C = pd.DataFrame(rows); C.to_csv(os.path.join(out, 'comparison.csv'), index=False)
    print(C.to_string(index=False))

if __name__ == '__main__':
    main()
