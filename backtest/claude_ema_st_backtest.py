"""
EMA 9/21 + Supertrend(10,3) intraday backtest on NSE F&O stocks — Claude, 2026-11-15.

Data: 1-minute candles [ts_ms, o, h, l, c, v] in .json.gz files (Dhan). Two layouts are read:
  bt-data/ema-st-12m/<SYM>.json.gz            (list of rows; 12-month fetch, tools/claude-fetch-ema-st-12m.js)
  bt-data/one-side-1m/<SYM>__<from>__<to>.json.gz  (dict with 'rows'; ~1 month already on disk)
Timeframes are built by resampling 1m -> 3m (entry), 5m (confirm), 15m (trend).
No look-ahead: a 5m/15m value is used only after that bar has CLOSED; entries fill at the NEXT 3m bar open.

Modes (same pullback trigger in all: 3m low touches EMA9, closes back above it with a green candle, vol > 1.2x avg):
  a  EMA-only   : EMA9>EMA21 on 3m/5m/15m                 ; early exit on 3m EMA cross
  b  ST-only    : Supertrend bullish on 3m/5m/15m          ; early exit on 3m Supertrend flip
  c  combined   : both                                     ; early exit on either
  d  combined, exits ONLY at SL / 2R target / 15:10
Shorts are the mirror image. SL = Supertrend line or 3-bar low (whichever is tighter but still below entry), target 2R.
Sizing: risk 1% of 100,000 per trade. Costs: 0.03% per side + 1 tick (0.05) slippage per side.
This tests the STOCK price, not the option premium (no theta / IV).

Usage:  python3 backtest/claude_ema_st_backtest.py <data_dir> <out_dir> [split_date YYYY-MM-DD]
"""
import sys, os, glob, gzip, json, math
import numpy as np, pandas as pd

CAP, RISK = 100000.0, 0.01
COST, TICK = 0.0003, 0.05
VOL_MULT, PDH_PCT = 1.2, 0.003
T_START, T_END, T_CLOSE = 9*60+30, 14*60+30, 15*60+10
MAX_PER_DAY = 3

def load(data_dir):
    out = {}
    for f in sorted(glob.glob(os.path.join(data_dir, '*.json.gz'))):
        sym = os.path.basename(f).split('__')[0].replace('.json.gz', '')
        d = json.load(gzip.open(f))
        rows = d['rows'] if isinstance(d, dict) else d
        if rows: out.setdefault(sym, []).extend(rows)
    frames = {}
    for s, rows in out.items():
        df = pd.DataFrame(rows, columns=['ts','open','high','low','close','volume']).drop_duplicates('ts').sort_values('ts')
        df.index = pd.to_datetime(df['ts'], unit='ms', utc=True).dt.tz_convert('Asia/Kolkata')
        frames[s] = df[['open','high','low','close','volume']].astype(float)
    return frames

def resample(df, rule):
    g = df.resample(rule, label='right', closed='left', origin='start_day', offset='9h15min')
    r = pd.DataFrame({'open': g['open'].first(), 'high': g['high'].max(), 'low': g['low'].min(),
                      'close': g['close'].last(), 'volume': g['volume'].sum()}).dropna()
    return r   # index = bar END time

def ema(s, n): return s.ewm(span=n, adjust=False).mean()

def supertrend(df, n=10, m=3.0):
    h, l, c = df['high'].values, df['low'].values, df['close'].values
    tr = np.maximum(h - l, np.maximum(abs(h - np.r_[c[0], c[:-1]]), abs(l - np.r_[c[0], c[:-1]])))
    atr = pd.Series(tr).ewm(alpha=1/n, adjust=False).mean().values
    hl2 = (h + l) / 2; ub = hl2 + m*atr; lb = hl2 - m*atr
    fu, fl = ub.copy(), lb.copy(); d = np.ones(len(c)); line = np.zeros(len(c))
    for i in range(1, len(c)):
        fu[i] = ub[i] if (ub[i] < fu[i-1] or c[i-1] > fu[i-1]) else fu[i-1]
        fl[i] = lb[i] if (lb[i] > fl[i-1] or c[i-1] < fl[i-1]) else fl[i-1]
        if d[i-1] == 1 and c[i] < fl[i]: d[i] = -1
        elif d[i-1] == -1 and c[i] > fu[i]: d[i] = 1
        else: d[i] = d[i-1]
        line[i] = fl[i] if d[i] == 1 else fu[i]
    return pd.Series(line, df.index), pd.Series(d, df.index)

def prep(df1):
    tfs = os.environ.get('TFS', '3min,5min,15min').split(',')   # entry, confirm, trend (e.g. TFS=15min,30min,60min)
    b3, b5, b15 = resample(df1, tfs[0]), resample(df1, tfs[1]), resample(df1, tfs[2])
    for b in (b3, b5, b15):
        b['ef'], b['es'] = ema(b['close'], 9), ema(b['close'], 21)
        b['st'], b['sd'] = supertrend(b)
    b3['vavg'] = b3['volume'].rolling(20).mean().shift(1)
    b3['lo3'], b3['hi3'] = b3['low'].rolling(3).min(), b3['high'].rolling(3).max()
    # higher TF values known at each 3m bar end (closed bars only: HTF bar end <= 3m bar end)
    for name, b in (('5', b5), ('15', b15)):
        h = b[['ef','es','sd']].rename(columns=lambda c: c + name)
        b3 = pd.merge_asof(b3.sort_index(), h.sort_index(), left_index=True, right_index=True, direction='backward')
    day = b3.index.date
    b3['day'] = day
    dly = b3.groupby('day').agg(H=('high','max'), L=('low','min'))
    dly[['pdh','pdl']] = dly[['H','L']].shift(1)
    b3 = b3.join(dly[['pdh','pdl']], on='day')
    b3['mins'] = b3.index.hour*60 + b3.index.minute   # bar END minute
    return b3.dropna(subset=['ef5','ef15','vavg','lo3'])

def run_symbol(sym, b, mode):
    o, h, l, c, v = (b[k].values for k in ('open','high','low','close','volume'))
    ef, es, st, sd = b['ef'].values, b['es'].values, b['st'].values, b['sd'].values
    up_e = (ef > es) & (b['ef5'].values > b['es5'].values) & (b['ef15'].values > b['es15'].values)
    dn_e = (ef < es) & (b['ef5'].values < b['es5'].values) & (b['ef15'].values < b['es15'].values)
    up_s = (sd == 1) & (b['sd5'].values == 1) & (b['sd15'].values == 1)
    dn_s = (sd == -1) & (b['sd5'].values == -1) & (b['sd15'].values == -1)
    up = {'a': up_e, 'b': up_s}.get(mode, up_e & up_s); dn = {'a': dn_e, 'b': dn_s}.get(mode, dn_e & dn_s)
    volok = v > VOL_MULT * b['vavg'].values
    longsig = up & (l <= ef) & (c > ef) & (c > o) & volok
    shortsig = dn & (h >= ef) & (c < ef) & (c < o) & volok
    mins, days, lo3, hi3 = b['mins'].values, b['day'].values, b['lo3'].values, b['hi3'].values
    pdh, pdl, idx = b['pdh'].values, b['pdl'].values, b.index
    trades, n, i, perday = [], len(c), 0, {}
    while i < n - 1:
        sig = 1 if longsig[i] else (-1 if shortsig[i] else 0)
        if not sig or not (T_START <= mins[i] <= T_END) or perday.get(days[i], 0) >= MAX_PER_DAY or days[i+1] != days[i]:
            i += 1; continue
        e = o[i+1] + sig * TICK                         # next bar open + slippage
        if sig == 1:
            if not np.isnan(pdh[i]) and pdh[i] > e and (pdh[i] - e) / e < PDH_PCT: i += 1; continue
            cands = [x for x in (st[i] if sd[i] == 1 else np.nan, lo3[i]) if not np.isnan(x) and x < e]
            if not cands: i += 1; continue
            sl = max(cands)
        else:
            if not np.isnan(pdl[i]) and pdl[i] < e and (e - pdl[i]) / e < PDH_PCT: i += 1; continue
            cands = [x for x in (st[i] if sd[i] == -1 else np.nan, hi3[i]) if not np.isnan(x) and x > e]
            if not cands: i += 1; continue
            sl = min(cands)
        r = abs(e - sl)
        if r < e * 0.0005: i += 1; continue             # risk smaller than ~cost noise
        tp = e + sig * 2 * r
        qty = math.floor(CAP * RISK / r)
        if qty < 1: i += 1; continue
        perday[days[i]] = perday.get(days[i], 0) + 1
        j, ex, why = i + 1, None, None
        while j < n:
            if days[j] != days[i]: ex, why = c[j-1], 'EOD_1510'; j -= 1; break
            hit_sl = (l[j] <= sl) if sig == 1 else (h[j] >= sl)
            hit_tp = (h[j] >= tp) if sig == 1 else (l[j] <= tp)
            if hit_sl: ex, why = sl, 'SL'; break           # SL first if both in one bar (conservative)
            if hit_tp: ex, why = tp, 'TARGET_2R'; break
            if mins[j] >= T_CLOSE: ex, why = c[j], 'EOD_1510'; break
            if mode != 'd':
                if mode in ('b', 'c') and sd[j] == -sig: ex, why = c[j], 'ST_FLIP'; break
                if mode in ('a', 'c') and ((ef[j] < es[j]) if sig == 1 else (ef[j] > es[j])): ex, why = c[j], 'EMA_CROSS'; break
            j += 1
        if ex is None: ex, why, j = c[n-1], 'EOD_1510', n - 1
        ex = ex - sig * TICK
        gross = sig * (ex - e) * qty
        cost = COST * (e + ex) * qty
        pnl = gross - cost
        trades.append(dict(sym=sym, side='CALL' if sig == 1 else 'PUT', day=str(days[i]), entry_time=str(idx[i+1]),
                           exit_time=str(idx[j]), entry=round(e, 2), sl=round(sl, 2), target=round(tp, 2), exit=round(ex, 2),
                           qty=qty, reason=why, pnl=round(pnl, 2), R=round(pnl / (r * qty), 3)))
        i = j + 1
    return trades

def stats(t):
    if t.empty: return dict(trades=0)
    w, ls = t[t.pnl > 0], t[t.pnl <= 0]
    eq = t.sort_values('exit_time').pnl.cumsum()
    dd = (eq - eq.cummax()).min()
    pf = w.pnl.sum() / -ls.pnl.sum() if len(ls) and ls.pnl.sum() < 0 else float('inf')
    return dict(trades=len(t), win_rate=round(100 * len(w) / len(t), 1), avg_win_R=round(w.R.mean(), 2) if len(w) else 0,
                avg_loss_R=round(ls.R.mean(), 2) if len(ls) else 0, profit_factor=round(pf, 2), net_R=round(t.R.sum(), 1),
                net_rs=round(t.pnl.sum()), max_dd_rs=round(dd), max_dd_pct=round(100 * dd / CAP, 1))

def main():
    data_dir, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    frames = load(data_dir)
    print('symbols', len(frames))
    prepped = {}
    for s, df in frames.items():
        try:
            b = prep(df)
            if len(b) > 50: prepped[s] = b
        except Exception as e: print('skip', s, e)
    allt = []
    for m in 'abcd':
        for s, b in prepped.items():
            for t in run_symbol(s, b, m): t['mode'] = m; allt.append(t)
    T = pd.DataFrame(allt)
    T.to_csv(os.path.join(out, 'trades.csv'), index=False)
    days = sorted(T.day.unique()) if len(T) else []
    split = sys.argv[3] if len(sys.argv) > 3 else (days[int(len(days) * 2 / 3)] if days else None)
    names = {'a': 'EMA only', 'b': 'Supertrend only', 'c': 'combined', 'd': 'combined, SL/2R/15:10 exits only'}
    comp, er, side = [], [], []
    for m in 'abcd':
        tm = T[T['mode'] == m]
        comp.append(dict(mode=m, name=names[m], period='ALL', **stats(tm)))
        comp.append(dict(mode=m, name=names[m], period=f'before {split}', **stats(tm[tm.day < split])))
        comp.append(dict(mode=m, name=names[m], period=f'from {split}', **stats(tm[tm.day >= split])))
        for k, g in tm.groupby('reason'): er.append(dict(mode=m, reason=k, trades=len(g), total_R=round(g.R.sum(), 1), avg_R=round(g.R.mean(), 2)))
        for k, g in tm.groupby('side'): side.append(dict(mode=m, side=k, **stats(g)))
    pd.DataFrame(comp).to_csv(os.path.join(out, 'comparison.csv'), index=False)
    pd.DataFrame(er).to_csv(os.path.join(out, 'exit_reasons.csv'), index=False)
    pd.DataFrame(side).to_csv(os.path.join(out, 'call_put.csv'), index=False)
    summ = T[T['mode'] == 'c'].groupby('sym').apply(lambda g: pd.Series(stats(g))).reset_index() if len(T) else pd.DataFrame()
    summ.to_csv(os.path.join(out, 'summary.csv'), index=False)
    try:
        import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(10, 5))
        for m in 'abcd':
            tm = T[T['mode'] == m].sort_values('exit_time')
            if len(tm): ax.plot(range(len(tm)), tm.R.cumsum().values, label=f'{m}: {names[m]}')
        ax.axhline(0, color='grey', lw=0.8); ax.set_xlabel('trade #'); ax.set_ylabel('cumulative R'); ax.legend(); ax.set_title('Equity curve (R)')
        fig.tight_layout(); fig.savefig(os.path.join(out, 'equity_curve.png'), dpi=110)
    except Exception as e: print('plot skipped', e)
    print('data days', days[0] if days else '-', '->', days[-1] if days else '-', 'split', split)
    print(pd.DataFrame(comp).to_string(index=False))
    print(pd.DataFrame(er).to_string(index=False))
    print(pd.DataFrame(side).to_string(index=False))

if __name__ == '__main__':
    main()
