"""move8 - every F&O stock close-to-close move >= 8% (2014-09 .. 2026-11), with when and why (NSE facts only).
Prices: bt-data/bhav-equity (NSE cash bhavcopy, F&O stocks of that day; prevClose = exchange-adjusted).
Why = (1) corporate action ex-date -> TECH (not a real move), (2) NSE filing T-5..T+1, (3) whole market (NIFTY),
(4) sector (same-industry F&O peers >= 4% same day / sector index). Missing = "—" with a reason. No AI, no Dhan.
  python backtest-s3/move8/analyze.py
"""
import datetime as dt, glob, json, math, os, re, sys
from collections import Counter, defaultdict
import pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'move8'); RAW = os.path.join(D, 'raw')
sys.path.insert(0, os.path.join(ROOT, 'backtest-s3', 'bigmove12'))
from analyze import ca_kind, ca_factor, parse_ts   # corporate-action + timestamp helpers from the 12-expiry study
sys.path.insert(0, os.path.dirname(__file__))
from classify import classify   # v2 subject-first classifier (v1 keyword matcher mislabelled boilerplate)
TH = 8.0
CAT_GU = {'governance': 'governance / fraud', 'operations': 'plant / કામકાજ', 'clarification': 'exchange સ્પષ્ટતા / અફવા', 'unclear': 'PDF વાંચવી પડે', 'routine': 'સામાન્ય filing', 'results': 'પરિણામ', 'order': 'ઓર્ડર', 'M&A': 'M&A / હિસ્સો', 'fund raise': 'ફંડ એકત્ર', 'regulator': 'નિયમનકાર / ટેક્સ', 'court': 'કોર્ટ / કેસ',
          'rating': 'રેટિંગ', 'management': 'મેનેજમેન્ટ', 'broker': 'analyst meet', 'none': 'સામાન્ય filing'}
SECTOR_INDEX = {'Information Technology': 'Nifty IT', 'Healthcare': 'Nifty Pharma', 'Automobile and Auto Components': 'Nifty Auto', 'Metals & Mining': 'Nifty Metal',
                'Fast Moving Consumer Goods': 'Nifty FMCG', 'Realty': 'Nifty Realty', 'Oil Gas & Consumable Fuels': 'Nifty Energy', 'Power': 'Nifty Energy',
                'Media Entertainment & Publication': 'Nifty Media', 'Financial Services': 'Nifty Financial Services'}
def isnum(x): return isinstance(x, (int, float)) and not (isinstance(x, float) and math.isnan(x))

def first(ix, names):
    """index % by current name, else its pre-2016 NSE name (S&P CNX Nifty, CNX IT, Bank Nifty ...)"""
    for n in names:
        if n and n in ix and isnum(ix[n]): return ix[n]
    return None

def load_idx(day):
    d = dt.date.fromisoformat(day); p = os.path.join(RAW, 'idx', f'ind_close_all_{d:%d%m%Y}.csv')
    if not os.path.exists(p): return {}
    try: x = pd.read_csv(p)
    except Exception: return {}
    x.columns = [c.strip() for c in x.columns]
    return {str(n).strip().lower(): pd.to_numeric(c, errors='coerce') for n, c in zip(x['Index Name'], x['Change(%)'])}

def main():
    P = pd.read_parquet(os.path.join(ROOT, 'data-s3', 'move8', 'panel2012.parquet')).sort_values(['sym', 'date'])
    days = sorted(P.date.unique()); di = {d: i for i, d in enumerate(days)}
    P['prevSess'] = P.groupby('sym').date.shift(1); P['prevCloseRaw'] = P.groupby('sym').close.shift(1)
    P['adjGap'] = (P.prevCloseRaw / P.prevClose - 1) * 100
    # corporate actions (NSE, all years)
    ca = defaultdict(list)
    for f in glob.glob(os.path.join(RAW, 'ca', '*.json')):
        j = json.load(open(f))
        for r in j.get('rows', []) if j.get('ok') else []:
            k = ca_kind(r.get('subject') or '')
            if not k: continue
            try: ex = dt.datetime.strptime(r['exDate'], '%d-%b-%Y').date().isoformat()
            except Exception: continue
            ca[(r['symbol'], ex)].append(f"{k} ({(r.get('subject') or '')[:60]})")
    sec = pd.read_csv(os.path.join(ROOT, 'bt-data', 'nse-sector', '2026-10-12', 'ind_niftytotalmarket_list.csv'))
    ind = dict(zip(sec.Symbol, sec.Industry)); name = dict(zip(sec.Symbol, sec['Company Name']))
    # announcements
    ann = defaultdict(list); annok = {}
    for f in glob.glob(os.path.join(RAW, 'ann', '*.json')):
        j = json.load(open(f)); annok[(j['symbol'], j['year'])] = j['ok']
        for a in j.get('rows', []) if j.get('ok') else []:
            ts = parse_ts(a.get('exchdisstime')) or parse_ts(a.get('an_dt'))
            if ts: ann[j['symbol']].append((ts, a))
    M = P[P.ret.abs() >= TH].copy()
    # same-day context: F&O moves >= 4% by industry and direction
    big4 = P[P.ret.abs() >= 4]
    peers = defaultdict(list)
    for s, d, r in zip(big4.sym, big4.date, big4.ret): peers[(d, ind.get(s), r > 0)].append(s)
    out = []
    for r in M.itertuples():
        up = r.ret > 0; i = di[r.date]
        tech = ca.get((r.sym, r.date), [])
        if isnum(r.adjGap) and abs(r.adjGap) > 2 and r.prevSess == (days[i - 1] if i else None) and not tech: tech = [f'NSE prev close બદલ્યો ({r.adjGap:+.1f}%)']
        ix = load_idx(r.date); nifty = first(ix, ['nifty 50', 'cnx nifty', 's&p cnx nifty']); sidx = SECTOR_INDEX.get(ind.get(r.sym))
        if ind.get(r.sym) == 'Financial Services' and 'bank' in str(name.get(r.sym, '')).lower(): sidx = 'Nifty Bank'
        sx = first(ix, [sidx.lower(), sidx.lower().replace('nifty ', 'cnx '), 'bank nifty' if sidx == 'Nifty Bank' else '', 'cnx finance' if sidx == 'Nifty Financial Services' else '']) if sidx else None
        pe = [x for x in peers.get((r.date, ind.get(r.sym), up), []) if x != r.sym] if ind.get(r.sym) else []
        # filings T-5 .. T+1
        lo = dt.datetime.fromisoformat(days[max(0, i - 5)]); hi = dt.datetime.fromisoformat(days[min(len(days) - 1, i + 1)]) + dt.timedelta(hours=23, minutes=59)
        open_t = dt.datetime.fromisoformat(r.date).replace(hour=9, minute=15); close_t = open_t.replace(hour=15, minute=30)
        prevclose_t = dt.datetime.fromisoformat(days[i - 1]).replace(hour=15, minute=30) if i else open_t
        items = []
        for ts, a in ann.get(r.sym, []):
            if not (lo <= ts <= hi): continue
            cat = classify(a.get('desc') or '', a.get('attchmntText') or '')
            timing = 'BEFORE' if ts < open_t else 'DURING' if ts <= close_t else 'AFTER'
            items.append({'ts': ts, 'src': 'NSE', 'cat': cat, 'timing': timing, 'text': re.sub(r'\s+', ' ', (a.get('attchmntText') or a.get('desc') or ''))[:220], 'fresh': ts > prevclose_t - dt.timedelta(hours=18)})
        bp = os.path.join(RAW, 'bse', f'{r.sym}_{r.date}.json'); bj = json.load(open(bp)) if os.path.exists(bp) else None
        for b in (bj or {}).get('rows', []) if (bj or {}).get('ok') else []:
            ts = None
            for k in ('DissemDT', 'NEWS_DT', 'DT_TM'):
                try: ts = dt.datetime.fromisoformat(str(b.get(k))[:19]); break
                except ValueError: pass
            if ts is None or not (lo <= ts <= hi): continue
            head = f"{b.get('NEWSSUB') or ''} {b.get('HEADLINE') or ''}"
            cat = classify(str(b.get('SUBCATNAME') or b.get('NEWSSUB') or ''), head, b.get('CATEGORYNAME') or '')
            timing = 'BEFORE' if ts < open_t else 'DURING' if ts <= close_t else 'AFTER'
            items.append({'ts': ts, 'src': 'BSE', 'cat': cat, 'timing': timing, 'text': re.sub(r'\s+', ' ', (b.get('HEADLINE') or b.get('NEWSSUB') or ''))[:220], 'fresh': ts > prevclose_t - dt.timedelta(hours=18)})
        bse_status = 'OK' if bj and bj.get('ok') else ('—' if bj is None else 'BSE: ' + str(bj.get('reason')))
        real = [x for x in items if x['cat'] not in ('routine', 'unclear')]
        before = sorted([x for x in real if x['timing'] == 'BEFORE'], key=lambda x: x['ts'], reverse=True)
        during = sorted([x for x in real if x['timing'] == 'DURING'], key=lambda x: x['ts'])
        after = sorted([x for x in real if x['timing'] == 'AFTER'], key=lambda x: x['ts'])
        yr = int(r.date[:4]); news_status = 'OK' if annok.get((r.sym, yr)) else 'NSE fetch નથી'
        market = isnum(nifty) and abs(nifty) >= 3 and (nifty > 0) == up
        sector = (len(pe) >= 3) or (isnum(sx) and abs(sx) >= 3 and (sx > 0) == up)
        key, kind, conf = None, None, None
        if tech: kind, conf = 'TECH (કોર્પોરેટ એક્શન)', 'સાચી ચાલ નથી'
        elif before and before[0]['fresh']: key, kind, conf = before[0], 'કંપનીના સમાચાર (ચાલ પહેલાં)', 'પાકું'
        elif during: key, kind, conf = during[0], 'કંપનીના સમાચાર (સત્ર દરમિયાન)', 'સંભવિત'
        elif market: kind, conf = 'આખું બજાર', 'સંભવિત'
        elif before: key, kind, conf = before[0], 'જૂના સમાચાર (T-5..T-1)', 'નબળું'
        elif sector: kind, conf = 'સેક્ટર ચાલ', 'સંભવિત'
        elif after: key, kind, conf = after[0], 'સમાચાર ચાલ પછી આવ્યા', 'નબળું'
        else: kind, conf = 'NSE/BSE પર કારણ મળ્યું નથી', 'નથી'
        why = (f"[{key['src']}] {CAT_GU.get(key['cat'], key['cat'])}: {key['text']}" if key else
               '; '.join(tech) if tech else f"NIFTY {nifty:+.2f}%" if kind == 'આખું બજાર' else
               f"{ind.get(r.sym)}: {len(pe)} બીજા F&O શેર ≥4% એ જ દિશામાં" + (f", {sidx} {sx:+.2f}%" if isnum(sx) else '') if kind == 'સેક્ટર ચાલ' else '—')
        out.append({'date': r.date, 'weekday': dt.date.fromisoformat(r.date).strftime('%a'), 'year': yr, 'symbol': r.sym, 'company': name.get(r.sym), 'industry': ind.get(r.sym),
                    'movePct': round(r.ret, 2), 'dir': 'UP' if up else 'DOWN', 'close': r.close, 'prevClose': r.prevClose, 'delivPct': getattr(r, 'delivPct', None),
                    'reasonType': kind, 'reason': why, 'confidence': conf, 'firstPublicIST': key['ts'].strftime('%Y-%m-%d %H:%M') if key else None,
                    'timing': key['timing'] if key else None, 'category': key['cat'] if key else None,
                    'nifty': None if not isnum(nifty) else round(float(nifty), 2), 'sectorIndex': sidx, 'sectorIndexPct': None if not isnum(sx) else round(float(sx), 2),
                    'peersSameDay': ' '.join(sorted(pe)[:12]) or None, 'peersN': len(pe), 'newsStatus': news_status, 'bseStatus': bse_status, 'source': key['src'] if key else None, 'nseItemsT5T1': len(items), 'nonRoutineItems': len(real),
                    'tech': '; '.join(tech) or None,
                    '_items': [{'ts': x['ts'].strftime('%Y-%m-%d %H:%M:%S'), 'src': x['src'], 'cat': x['cat'], 'timing': x['timing'], 'fresh': x['fresh'], 'text': x['text']} for x in items],
                    'marketDay': bool(market), 'sectorDay': bool(sector)})
    json.dump([{k: v for k, v in o.items()} for o in out], open(os.path.join(D, 'moves8_items.json'), 'w', encoding='utf8'), ensure_ascii=False, default=str)
    out = [{k: v for k, v in o.items() if k != '_items'} for o in out]
    O = pd.DataFrame(out).sort_values(['date', 'movePct'], key=lambda c: c if c.name == 'date' else -c.abs())
    O.to_csv(os.path.join(D, 'moves8.csv'), index=False, encoding='utf-8-sig')
    print(len(O), O.reasonType.value_counts().to_dict())
    print(O.groupby('year').reasonType.value_counts().unstack(fill_value=0).to_string())
if __name__ == '__main__': main()
