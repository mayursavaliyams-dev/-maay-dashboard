"""bigmove12 STEPS 2-5 + 7 - corporate actions, big-move days, T-5..T+5 windows, NSE news match, master files.
Descriptive study only (no strategy, no tuning, no live config). Offline: reads data-s3/bigmove12/*.parquet + raw JSON.
null != 0: every missing value stays None/NaN and carries a reason column where the order asks for one.
  python backtest-s3/bigmove12/analyze.py
"""
import glob, gzip, json, math, os, re, datetime as dt
from collections import defaultdict
import numpy as np
import pandas as pd

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'bigmove12')
EXPIRIES = ['2025-11-25', '2025-12-30', '2026-01-27', '2026-02-24', '2026-03-30', '2026-04-28', '2026-05-26', '2026-06-30',
            '2026-07-28', '2026-08-25', '2026-09-29', '2026-10-27', '2026-11-23']   # first = previous expiry (series start anchor)
TH = dict(movePct=4.0, optMult=2.0, optMinPrev=1.0, optMinContracts=50, runDays=3, runCum=8.0, rvolSig=2.0, delivSig=1.5, oiSig=10.0, follow=2.0)
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

def isnum(x): return x is not None and not (isinstance(x, float) and math.isnan(x))
def pct(a, b): return (a / b - 1) * 100 if isnum(a) and isnum(b) and b else None

# ---------------------------------------------------------------- corporate actions (STEP 2)
def ca_kind(subject):
    s = subject.lower()
    if 'split' in s: return 'SPLIT'
    if 'bonus' in s: return 'BONUS'
    if 'rights' in s: return 'RIGHTS'
    if 'demerger' in s: return 'DEMERGER'
    if 'dividend' in s: return 'DIVIDEND'
    return None
def ca_factor(kind, subject):
    """share-count factor for split/bonus (prices before ex-date / factor). None when the text does not state it."""
    if kind == 'SPLIT':
        m = re.findall(r'R[se]\.?\s*([\d.]+)', subject)
        if len(m) >= 2 and float(m[1]) > 0: return float(m[0]) / float(m[1])
    if kind == 'BONUS':
        m = re.search(r'(\d+)\s*:\s*(\d+)', subject)
        if m: a, b = int(m.group(1)), int(m.group(2)); return (a + b) / b
    return None
def load_ca(universe):
    rows = []
    for r in json.load(open(os.path.join(D, 'raw', 'corp-actions-20251101-20261130.json'))):
        k = ca_kind(r['subject'])
        if not k or r['symbol'] not in universe or r.get('exDate') in (None, '-', ''): continue
        try: ex = dt.datetime.strptime(r['exDate'], '%d-%b-%Y').date().isoformat()
        except ValueError: continue
        rows.append({'symbol': r['symbol'], 'exDate': ex, 'kind': k, 'factor': ca_factor(k, r['subject']), 'subject': r['subject']})
    return pd.DataFrame(rows).drop_duplicates(['symbol', 'exDate', 'kind'])

# ---------------------------------------------------------------- helpers
def contract(sym, expiry, typ, strike):
    y, m, d = expiry.split('-')
    return f"{sym} {int(d)} {MON[int(m) - 1]} {y} {typ} {strike:,.2f}"
def oi_class(ret, oichg):
    if not isnum(ret) or not isnum(oichg) or ret == 0 or oichg == 0: return None
    if ret > 0: return 'LONG BUILDUP' if oichg > 0 else 'SHORT COVER'
    return 'SHORT BUILDUP' if oichg > 0 else 'LONG UNWIND'
def series_of(day):
    for i in range(1, len(EXPIRIES)):
        if EXPIRIES[i - 1] < day <= EXPIRIES[i]: return EXPIRIES[i]
    return None
def parse_ts(s):
    for f in ('%d-%b-%Y %H:%M:%S', '%Y-%m-%d %H:%M:%S'):
        try: return dt.datetime.strptime(s, f)
        except (ValueError, TypeError): pass
    return None

def is_big(ret, best_mult):
    """BIG MOVE rule (STEP 3): |close-to-close %| >= 4 OR best eligible ATM+-3 option multiple >= 2."""
    return (isnum(ret) and abs(ret) >= TH['movePct']) or (isnum(best_mult) and best_mult >= TH['optMult'])
def eligible(prev, contracts, prev_contracts):
    """option row usable: previous close >= Rs 1 and >= 50 contracts traded on both days (missing = not eligible)."""
    return isnum(prev) and prev >= TH['optMinPrev'] and isnum(contracts) and contracts >= TH['optMinContracts'] and isnum(prev_contracts) and prev_contracts >= TH['optMinContracts']
def ist_of_epoch(sec): return dt.datetime.fromtimestamp(sec, IST).replace(tzinfo=None)

# ---------------------------------------------------------------- news classification (STEP 5)
CATS = [('results', r'financial result|integrated filing|results?\b|quarterly'), ('order', r'order|contract|letter of award|bagging'),
        ('M&A', r'acqui|amalgamation|merger|demerger|scheme of arrangement|takeover|stake|joint venture|divest'),
        ('fund raise', r'qualified institution|qip|preferential|rights issue|fund rais|debenture|ncd|allotment of|warrants'),
        ('regulator', r'sebi|rbi|usfda|fda|warning letter|inspection|regulat|gst|income tax|tax demand|penalty|show cause|notice'),
        ('court', r'litigation|court|nclt|tribunal|arbitration|dispute'), ('rating', r'credit rating|rating'),
        ('management', r'director|key managerial|resignation|appointment|ceo|cfo|chairman|managing'),
        ('broker', r'analyst|investor meet|con\. call|conference call')]
ROUTINE = r'trading window|newspaper|loss of share|duplicate share|certificate under|regulation 74|esop|esos|shareholders meeting|postal ballot|annual report|book closure|record date|general updates|updates$|copy of|disclosure of voting|reg\. 39|intimation of record'
def categorize(desc, text):
    s = f"{desc} {text}".lower()
    if re.search(ROUTINE, desc.lower() if desc else ''): return 'none'
    for c, pat in CATS:
        if re.search(pat, s): return c
    return 'none'

def main():
    S = json.load(open(os.path.join(D, 'sessions.json')))['sessions']
    sidx = {d: i for i, d in enumerate(S)}
    cm = pd.read_parquet(os.path.join(D, 'cm.parquet')); fut = pd.read_parquet(os.path.join(D, 'fo_fut.parquet'))
    opt = pd.read_parquet(os.path.join(D, 'fo_opt.parquet')); ix = pd.read_parquet(os.path.join(D, 'index.parquet'))
    holidays = json.load(open(os.path.join(D, 'raw', 'holidays.json')))
    uni_by_day = fut.groupby('day').TckrSymb.apply(set).to_dict()
    universe = set().union(*uni_by_day.values())
    cm = cm[cm.SYMBOL.isin(universe) & (cm.SERIES == 'EQ')].drop_duplicates(['day', 'SYMBOL'])
    ca = load_ca(universe); ca.to_csv(os.path.join(D, 'corporate_actions.csv'), index=False)
    tech = defaultdict(list)
    for r in ca.itertuples(): tech[(r.symbol, r.exDate)].append(r.kind)
    # sector / group map (NSE total-market list; Adani + insurer groups by company name)
    sec = pd.read_csv(os.path.join(ROOT, 'bt-data', 'nse-sector', '2026-10-12', 'ind_niftytotalmarket_list.csv'))
    group = {}
    for r in sec.itertuples():
        g = [r.Industry]; n = r._1.lower()
        if 'adani' in n: g.append('ADANI GROUP')
        if 'insurance' in n or ' life ' in f' {n} ': g.append('INSURERS')
        group[r.Symbol] = g
    # ------------------------------------------------ per-symbol daily panel
    oi = fut.groupby(['TckrSymb', 'day']).OpnIntrst.sum().rename('oi').reset_index().rename(columns={'TckrSymb': 'SYMBOL'})
    p = cm.merge(oi, on=['SYMBOL', 'day'], how='left').sort_values(['SYMBOL', 'day'])
    p['si'] = p.day.map(sidx)
    out = []
    for sym, g in p.groupby('SYMBOL'):
        g = g.sort_values('si').copy()
        g['ret'] = (g.CLOSE_PRICE / g.PREV_CLOSE - 1) * 100
        g['gap'] = (g.OPEN_PRICE / g.PREV_CLOSE - 1) * 100
        g['vsVwap'] = (g.CLOSE_PRICE / g.AVG_PRICE - 1) * 100
        # share-count factor per day: corp-action factor, else the exchange's own prev-close adjustment
        prevc = g.CLOSE_PRICE.shift(1)
        adj = (prevc / g.PREV_CLOSE).where(g.si.diff() == 1)
        g['techKinds'] = [tech.get((sym, d), []) + (['PREV_CLOSE_ADJUSTED'] if isnum(a) and abs(a - 1) > 0.02 and not tech.get((sym, d)) else []) for d, a in zip(g.day, adj)]
        f = []
        for d, a, k in zip(g.day, adj, g.techKinds):
            cf = [x for x in ca[(ca.symbol == sym) & (ca.exDate == d)].factor if isnum(x)]
            f.append(cf[0] if cf else (a if isnum(a) and a > 1.3 and k else 1.0))
        g['shareFactor'] = f
        cum = np.cumprod(np.array(f, dtype=float)[::-1])[::-1]          # factor from day i forward
        later = np.append(cum[1:], 1.0)                                  # product of factors AFTER day i
        g['volAdj'] = g.TTL_TRD_QNTY * later; g['oiAdj'] = g.oi * later
        g['rvol'] = g.volAdj / g.volAdj.shift(1).rolling(20, min_periods=20).mean()
        g['deliv20'] = g.DELIV_PER.shift(1).rolling(20, min_periods=20).mean()
        g['oiChg'] = (g.oiAdj / g.oiAdj.shift(1) - 1) * 100
        g.loc[g.si.diff() != 1, ['ret', 'oiChg']] = np.nan
        g['oiClass'] = [oi_class(r, o) for r, o in zip(g.ret, g.oiChg)]
        g['tech'] = g.techKinds.apply(bool)
        g['inFO'] = [sym in uni_by_day.get(d, ()) for d in g.day]
        out.append(g)
    P = pd.concat(out).reset_index(drop=True)
    key = {(r.SYMBOL, r.day): i for i, r in enumerate(P[['SYMBOL', 'day']].itertuples())}
    # ------------------------------------------------ options: nearest monthly, ATM+-3 of the previous close
    opt = opt[opt.TckrSymb.isin(universe)]
    prev_vol = opt[['day', 'TckrSymb', 'XpryDt', 'StrkPric', 'OptnTp', 'TtlTradgVol']].copy()
    prev_vol['day'] = prev_vol.day.map(lambda d: S[sidx[d] + 1] if sidx[d] + 1 < len(S) else None)
    prev_vol = prev_vol.rename(columns={'TtlTradgVol': 'prevContracts'})
    o = opt.merge(prev_vol, on=['day', 'TckrSymb', 'XpryDt', 'StrkPric', 'OptnTp'], how='left')
    near = o.groupby(['TckrSymb', 'day']).XpryDt.min().rename('near').reset_index()
    o = o.merge(near, on=['TckrSymb', 'day']); o = o[o.XpryDt == o.near]
    pcl = P.set_index(['SYMBOL', 'day']).PREV_CLOSE
    opt_by = {}
    for (sym, d), g in o.groupby(['TckrSymb', 'day']):
        ref = pcl.get((sym, d))
        if not isnum(ref): continue
        ks = np.sort(g.StrkPric.unique()); a = int(np.argmin(np.abs(ks - ref))); band = set(ks[max(0, a - 3): a + 4]); atm = ks[a]
        rec = {'atm': atm, 'expiry': g.XpryDt.iloc[0]}
        for typ in ('CE', 'PE'):
            h = g[(g.OptnTp == typ) & g.StrkPric.isin(band)]
            at = h[h.StrkPric == atm]; rec[f'atm{typ}'] = float(at.ClsPric.iloc[0]) if len(at) else None
            ok = h[[eligible(a, b, c) for a, b, c in zip(h.PrvsClsgPric, h.TtlTradgVol, h.prevContracts)]]
            if len(ok):
                b = ok.assign(m=ok.ClsPric / ok.PrvsClsgPric).sort_values('m', ascending=False).iloc[0]
                rec[f'best{typ}'] = {'contract': contract(sym, b.XpryDt, typ, b.StrkPric), 'prev': float(b.PrvsClsgPric), 'close': float(b.ClsPric), 'mult': float(b.m)}
            else: rec[f'best{typ}'] = None
        opt_by[(sym, d)] = rec
    # ------------------------------------------------ big-move days (STEP 3)
    moves = []
    for r in P.itertuples():
        if r.day <= EXPIRIES[0] or r.day > EXPIRIES[-1] or not r.inFO: continue
        ob = opt_by.get((r.SYMBOL, r.day), {})
        bm = max([x['mult'] for x in (ob.get('bestCE'), ob.get('bestPE')) if x] or [None], key=lambda v: v or 0)
        if not is_big(r.ret, bm): continue
        big_px = isnum(r.ret) and abs(r.ret) >= TH['movePct']; big_opt = isnum(bm) and bm >= TH['optMult']
        moves.append({'r': r, 'ob': ob, 'trigger': '+'.join([x for x, y in (('STOCK>=4%', big_px), ('OPTION>=2x', big_opt)) if y]), 'tech': r.tech})
    # one-side runs (TECH day breaks a run)
    runs = []
    for sym, g in P[P.day > EXPIRIES[0]].groupby('SYMBOL'):
        cur = []
        for r in list(g.itertuples()) + [None]:
            sg = None if r is None or not isnum(r.ret) or r.tech or r.ret == 0 else (1 if r.ret > 0 else -1)
            if cur and (sg is None or sg != cur[0][1]):
                if len(cur) >= TH['runDays']:
                    c = (np.prod([1 + x[0].ret / 100 for x in cur]) - 1) * 100
                    if abs(c) >= TH['runCum']: runs.append({'symbol': sym, 'from': cur[0][0].day, 'to': cur[-1][0].day, 'days': len(cur), 'cumPct': round(c, 2), 'dir': 'UP' if cur[0][1] > 0 else 'DOWN', 'expiry': series_of(cur[-1][0].day)})
                cur = []
            if sg is not None: cur.append((r, sg))
    runs = [x for x in runs if x['expiry']]
    run_day = {}
    for i, x in enumerate(runs):
        for d in S[sidx[x['from']]: sidx[x['to']] + 1]: run_day[(x['symbol'], d)] = f"RUN{i + 1} {x['dir']} {x['days']}d {x['cumPct']:+.1f}%"
    # ------------------------------------------------ windows (STEP 4)
    def row_at(sym, si):
        if si >= len(S): return None, f'after data end ({S[-1]})'
        if si < 0: return None, 'before data start'
        k = key.get((sym, S[si]));
        return (P.iloc[k], None) if k is not None else (None, 'no NSE row that day')
    windows, M = [], []
    m1_cache = {}
    def move_minute(sym, day, prev, ret):
        """IST hh:mm when the day first reached half of its close-to-close move (1-min Dhan cache), else None."""
        if sym not in m1_cache:
            bars = {}
            for f in glob.glob(os.path.join(ROOT, 'data-s3', 'e14', 'm1', sym, '*.json.gz')):
                try: j = json.loads(gzip.decompress(open(f, 'rb').read()))
                except Exception: continue
                for t, h, l in zip(j['t'], j['h'], j['l']): bars[t] = (h, l)
            m1_cache[sym] = bars
        bars = m1_cache[sym]; lvl = prev * (1 + ret / 200)
        for t in sorted(bars):
            tt = ist_of_epoch(t)
            if tt.date().isoformat() != day: continue
            h, l = bars[t]
            if (ret > 0 and h >= lvl) or (ret < 0 and l <= lvl): return tt
        return None
    news = {}
    for f in glob.glob(os.path.join(D, 'raw', 'news', '*.json')):
        j = json.load(open(f)); news[j['symbol']] = j
    for mv in moves:
        r = mv['r']; si = sidx[r.day]; dirn = 1 if (r.ret or 0) >= 0 else -1
        ob = mv['ob']; bce, bpe = ob.get('bestCE'), ob.get('bestPE')
        best = max([x for x in (bce, bpe) if x], key=lambda x: x['mult'], default=None)
        bestSide = None if not best else ('CE' if best is bce else 'PE')
        wins, pre_sig, reasons = [], False, []
        chain, fchain = 1.0, 1.0
        for k in range(-5, 6):
            w, why = row_at(r.SYMBOL, si + k)
            if w is None:
                wins.append({'k': k, 'day': S[si + k] if 0 <= si + k < len(S) else None, 'reason': why}); continue
            ow = opt_by.get((r.SYMBOL, w.day), {})
            if isnum(w.ret): chain = chain * (1 + w.ret / 100)
            cumw = (chain - 1) * 100            # cumulative % from the T-6 close (window start), exchange-adjusted daily returns
            if k > 0 and isnum(w.ret): fchain = fchain * (1 + w.ret / 100)
            d20 = w.deliv20
            row = {'k': k, 'day': w.day, 'closePct': w.ret, 'cumPct': cumw, 'cumAfterT': (fchain - 1) * 100 if k > 0 else None, 'rvol': w.rvol, 'delivPct': w.DELIV_PER, 'deliv20': d20, 'oiChgPct': w.oiChg, 'oiClass': w.oiClass,
                   'atmCE': ow.get('atmCE'), 'atmPE': ow.get('atmPE'), 'tech': ','.join(w.techKinds) or None, 'reason': None}
            if k < 0:
                if isnum(w.rvol) and w.rvol >= TH['rvolSig']: pre_sig = True; reasons.append(f'T{k} RVOL {w.rvol:.1f}x')
                if isnum(w.DELIV_PER) and isnum(d20) and d20 > 0 and w.DELIV_PER >= TH['delivSig'] * d20: pre_sig = True; reasons.append(f'T{k} deliv {w.DELIV_PER:.0f}% vs {d20:.0f}%')
                if isnum(w.oiChg) and w.oiChg >= TH['oiSig'] and isnum(w.ret) and (w.ret > 0) == (dirn > 0): pre_sig = True; reasons.append(f'T{k} OI {w.oiChg:+.0f}% {w.oiClass}')
            wins.append(row)
        fut_rows = [x for x in wins if x['k'] > 0 and x.get('reason') is None]
        if not fut_rows: follow, follow_n = None, 0
        else:
            c = fut_rows[-1]['cumAfterT'] * dirn; follow_n = len(fut_rows)
            follow = 'follow-through' if c >= TH['follow'] else 'reversal' if c <= -TH['follow'] else 'flat'
        # ---------------- news
        nj = news.get(r.SYMBOL); items, status = [], 'NOT FETCHED'
        lo = dt.datetime.fromisoformat(S[max(0, si - 5)]); hi = dt.datetime.fromisoformat(S[si + 1] if si + 1 < len(S) else r.day) + dt.timedelta(hours=23, minutes=59, seconds=59)
        open_t = dt.datetime.fromisoformat(r.day).replace(hour=9, minute=15); close_t = open_t.replace(hour=15, minute=30)
        prev_close_t = dt.datetime.fromisoformat(S[si - 1]).replace(hour=15, minute=30)
        mm = None
        if nj and nj['ann']['ok']:
            status = 'OK'
            allrows = [(parse_ts(a.get('exchdisstime') or a.get('an_dt')), a) for a in nj['ann']['rows']]
            for ts, a in allrows:
                if ts is None or not (lo <= ts <= hi): continue
                cat = categorize(a.get('desc') or '', a.get('attchmntText') or '')
                if ts < open_t: timing = 'BEFORE'
                elif ts <= close_t:
                    if mm is None: mm = move_minute(r.SYMBOL, r.day, r.PREV_CLOSE, r.ret) if isnum(r.ret) and r.ret else False
                    timing = 'UNCLEAR' if not mm else ('BEFORE' if ts < mm else 'AFTER')
                else: timing = 'AFTER'
                d = ts.date().isoformat(); hm = ts.hour * 100 + ts.minute
                ew = ts.weekday() >= 5 or d in holidays or hm >= 1530
                att = a.get('attchmntFile') or ''
                if not att or att in ('-', 'None'): tag = 'UNVERIFIED'
                elif ts <= prev_close_t: tag = 'OLD'
                else:
                    earlier = [t2 for t2, a2 in allrows if t2 and ts - dt.timedelta(days=30) <= t2 < ts and categorize(a2.get('desc') or '', a2.get('attchmntText') or '') == cat]
                    tag = 'OLD + NEW UPDATE' if cat != 'none' and earlier else 'NEW'
                items.append({'ts': ts.strftime('%Y-%m-%d %H:%M:%S'), 'desc': (a.get('desc') or '')[:90], 'text': (a.get('attchmntText') or '')[:160], 'category': cat, 'tag': tag, 'timing': timing, 'eveningWeekend': ew})
        elif nj: status = 'FETCH FAILED ' + nj['ann'].get('reason', '')
        bms = []
        if nj and nj['bm']['ok']:
            for b in nj['bm']['rows']:
                try: bd = dt.datetime.strptime(b.get('bm_date', ''), '%d-%b-%Y')
                except ValueError: continue
                if lo <= bd <= hi: bms.append({'date': bd.date().isoformat(), 'purpose': (b.get('bm_purpose') or '')[:80]})
        real = [x for x in items if x['category'] != 'none']
        timing = 'BEFORE' if any(x['timing'] == 'BEFORE' for x in real) else 'AFTER' if any(x['timing'] == 'AFTER' for x in real) else 'UNCLEAR' if real else None
        first = min(real, key=lambda x: x['ts']) if real else None
        mrow = {'expiry': series_of(r.day), 'date': r.day, 'weekday': dt.date.fromisoformat(r.day).strftime('%a'), 'symbol': r.SYMBOL, 'dir': 'UP' if dirn > 0 else 'DOWN', 'trigger': mv['trigger'],
                'tech': ','.join(r.techKinds) or None, 'movePct': r.ret, 'gapPct': r.gap, 'rvol': r.rvol, 'delivPct': r.DELIV_PER, 'closeVsVwapPct': r.vsVwap, 'futOiChgPct': r.oiChg, 'oiClass': r.oiClass,
                'bestCE': bce['contract'] if bce else None, 'bestCEprev': bce['prev'] if bce else None, 'bestCEclose': bce['close'] if bce else None, 'bestCEmult': bce['mult'] if bce else None,
                'bestPE': bpe['contract'] if bpe else None, 'bestPEprev': bpe['prev'] if bpe else None, 'bestPEclose': bpe['close'] if bpe else None, 'bestPEmult': bpe['mult'] if bpe else None,
                'bestMult': best['mult'] if best else None, 'bestSide': bestSide, 'sideMatched': None if not best else ((bestSide == 'CE') == (dirn > 0)),
                'oneSideRun': run_day.get((r.SYMBOL, r.day)), 'preMoveSignal': pre_sig, 'preMoveReasons': '; '.join(reasons) or None, 'followThrough': follow, 'followDays': follow_n,
                'newsStatus': status, 'newsItems': len(real), 'newsTiming': timing, 'firstNewsIST': first['ts'] if first else None, 'firstNewsCat': first['category'] if first else None,
                'firstNewsTag': first['tag'] if first else None, 'firstNewsDesc': (first['text'] or first['desc']) if first else None,
                'eveningWeekend': any(x['eveningWeekend'] and x['timing'] == 'BEFORE' for x in real), 'boardMeetings': '; '.join(f"{b['date']} {b['purpose']}" for b in bms) or None,
                'moveMinuteIST': mm.strftime('%H:%M') if mm else None, 'groups': '|'.join(group.get(r.SYMBOL, [])) or None, 'sectorDay': None, 'items': items}
        M.append(mrow)
        for w in wins: windows.append({'expiry': mrow['expiry'], 'date': r.day, 'symbol': r.SYMBOL, **w})
    # sector days: >= 4 non-TECH big moves of one group, same day, same direction
    sd = defaultdict(list)
    for m in M:
        if m['tech']: continue
        for g in (m['groups'] or '').split('|'):
            if g: sd[(m['date'], g, m['dir'])].append(m['symbol'])
    sector_days = [{'date': d, 'group': g, 'dir': di, 'symbols': ' '.join(sorted(v)), 'n': len(v)} for (d, g, di), v in sd.items() if len(v) >= 4]
    for m in M:
        tags = [f"{x['group']} {x['dir']} ({x['n']})" for x in sector_days if x['date'] == m['date'] and x['dir'] == m['dir'] and m['symbol'] in x['symbols'].split()]
        m['sectorDay'] = '; '.join(tags) or None
        if m['tech'] is None and m['sectorDay'] and m['firstNewsCat'] is None: m['firstNewsCat'] = 'macro/sector'
    # ------------------------------------------------ outputs (STEP 7)
    os.makedirs(D, exist_ok=True)
    pd.DataFrame([{k: v for k, v in m.items() if k != 'items'} for m in M]).to_csv(os.path.join(D, 'master_moves.csv'), index=False)
    W = pd.DataFrame(windows); W.to_parquet(os.path.join(D, 'master_windows.parquet'), index=False)
    pd.DataFrame(runs).to_csv(os.path.join(D, 'one_side_runs.csv'), index=False)
    pd.DataFrame(sector_days).sort_values(['date', 'group']).to_csv(os.path.join(D, 'sector_days.csv'), index=False)
    json.dump({'moves': M, 'thresholds': TH, 'expiries': EXPIRIES[1:], 'sessions': S, 'runs': runs, 'sectorDays': sector_days}, open(os.path.join(D, 'analysis.json'), 'w'), default=str)
    # daily context for the PDFs: every session's NIFTY % / VIX
    ctx = {}
    for d, g in ix.groupby('day'):
        n = g[g['index'] == 'Nifty 50']; v = g[g['index'] == 'India VIX']
        ctx[d] = {'nifty': float(n.chgPct.iloc[0]) if len(n) else None, 'vix': float(v.close.iloc[0]) if len(v) else None}
    json.dump(ctx, open(os.path.join(D, 'daily_context.json'), 'w'))
    summ = []
    for e in EXPIRIES[1:]:
        ms = [m for m in M if m['expiry'] == e]; ok = [m for m in ms if not m['tech']]
        lo_i = sidx[S[[i for i, d in enumerate(S) if d > EXPIRIES[EXPIRIES.index(e) - 1]][0]]]; hi_i = sidx[e]
        summ.append({'expiry': e, 'seriesFrom': S[lo_i], 'seriesTo': e, 'sessions': hi_i - lo_i + 1, 'bigMoves': len(ok), 'up': sum(m['dir'] == 'UP' for m in ok), 'down': sum(m['dir'] == 'DOWN' for m in ok),
                     'techExcluded': len(ms) - len(ok), 'newsBefore': sum(m['newsTiming'] == 'BEFORE' for m in ok), 'newsAfter': sum(m['newsTiming'] == 'AFTER' for m in ok),
                     'newsUnclear': sum(m['newsTiming'] == 'UNCLEAR' for m in ok), 'newsNone': sum(m['newsTiming'] is None for m in ok), 'eveningWeekend': sum(m['eveningWeekend'] for m in ok),
                     'sectorDays': len({(x['date'], x['group'], x['dir']) for x in sector_days if series_of(x['date']) == e}), 'opt5x': sum((m['bestMult'] or 0) >= 5 for m in ok),
                     'preMoveSignalPct': round(100 * sum(m['preMoveSignal'] for m in ok) / len(ok), 1) if ok else None,
                     'followThroughPct': round(100 * sum(m['followThrough'] == 'follow-through' for m in ok) / max(1, sum(m['followThrough'] is not None for m in ok)), 1) if ok else None,
                     'oneSideRuns': sum(x['expiry'] == e for x in runs)})
        need = [m for m in ok if m['newsTiming'] is None]
        pd.DataFrame([{'expiry': e, 'date': m['date'], 'symbol': m['symbol'], 'movePct': None if not isnum(m['movePct']) else round(m['movePct'], 2),
                       'bestOption': (m['bestCE'] if m['bestSide'] == 'CE' else m['bestPE']) if m['bestSide'] else None, 'multiple': None if m['bestMult'] is None else round(m['bestMult'], 2),
                       'rvol': None if not isnum(m['rvol']) else round(m['rvol'], 2), 'oiClass': m['oiClass'], 'nseItemsFound': f"{len(m['items'])} routine/none ({m['newsStatus']})"} for m in need],
                     columns=['expiry', 'date', 'symbol', 'movePct', 'bestOption', 'multiple', 'rvol', 'oiClass', 'nseItemsFound']).to_csv(os.path.join(D, f'need_news_{e}.csv'), index=False)
    pd.DataFrame(summ).to_csv(os.path.join(D, 'summary_by_expiry.csv'), index=False)
    print(pd.DataFrame(summ).to_string())
    return M

if __name__ == '__main__': main()
