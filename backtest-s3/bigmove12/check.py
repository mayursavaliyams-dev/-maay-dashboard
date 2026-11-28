"""bigmove12 STEP 8 - self-check: 2 random pages per PDF, 3 numbers per page compared with the RAW NSE files
(sec_bhavdata_full CSV for stock %, FO UDiFF zip for option close). Writes reports/s3/bigmove12/CHECK.md.
Needs: node backtest-s3/bigmove12/check-extract.mjs first."""
import json, os, random, re, zipfile, datetime as dt
import pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'bigmove12'); RAW = os.path.join(D, 'raw')
pages = json.load(open(os.path.join(D, 'check-pages.json'), encoding='utf8'))
rng = random.Random(1925)
_cm, _fo = {}, {}
def raw_pct(sym, iso):
    d = dt.date.fromisoformat(iso)
    if iso not in _cm:
        c = pd.read_csv(os.path.join(RAW, 'cm', f"sec_bhavdata_full_{d:%d%m%Y}.csv"), skipinitialspace=True); c.columns = [x.strip() for x in c.columns]
        c['SERIES'] = c.SERIES.str.strip(); _cm[iso] = c[c.SERIES == 'EQ'].set_index('SYMBOL')
    c = _cm[iso]
    if sym not in c.index: return None
    r = c.loc[sym]; return round((float(r.CLOSE_PRICE) / float(r.PREV_CLOSE) - 1) * 100, 2)
def raw_opt(sym, iso, exp, typ, strike):
    d = dt.date.fromisoformat(iso)
    if iso not in _fo:
        z = zipfile.ZipFile(os.path.join(RAW, 'fo', f"BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip")); _fo[iso] = pd.read_csv(z.open(z.namelist()[0]), low_memory=False)
    f = _fo[iso]; h = f[(f.TckrSymb == sym) & (f.XpryDt == exp) & (f.OptnTp == typ) & (f.StrkPric == strike) & (f.FinInstrmTp == 'STO')]
    return float(h.ClsPric.iloc[0]) if len(h) else None
MON = {m: i + 1 for i, m in enumerate(['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'])}
DATE = re.compile(r'(\d{2})/(\d{2})/(\d{2})\s+· NIFTY'); ROW = re.compile(r'\b([A-Z][A-Z0-9&\-]{1,14})\s+(?:RUN\d+[^%]*?%\s+)?(?:[A-Za-z][^\d%]{0,60}?\(\d+\)\s+)?([+-]\d+\.\d{2})%')
OPT = re.compile(r'([A-Z][A-Z0-9&\-]{1,14}) (\d{1,2}) ([A-Z]{3}) (\d{4}) (CE|PE) ([\d,]+\.\d{2})\s+₹([\d,]+\.\d{2})\s+→\s+₹([\d,]+\.\d{2})')
CARD = re.compile(r'([A-Z][A-Z0-9&\-]{1,14})\s+·\s+\S.{0,40}?(\d{2})/(\d{2})/(\d{2})\s+·\s+([+-]\d+\.\d{2})%')
TROW = re.compile(r'T([+-]\d)\s+(\d{2})/(\d{2})/(\d{2})\s+([+-]\d+\.\d{2})%')
L = ['# bigmove12 self-check (STEP 8)', '', f"Run {dt.datetime.now():%Y-%m-%d %H:%M} IST. Seed 1925: 2 random pages per PDF (page ≥ 2), 3 numbers per page vs RAW NSE files (not the parquet).", '',
     '| PDF | page | number | PDF value | raw NSE value | result |', '|---|---|---|---|---|---|']
tot = bad = 0
for f, ps in pages.items():
    # day header in force at the start of each page
    cur, start_day = None, []
    for t in ps:
        start_day.append(cur); hs = DATE.findall(t)
        if hs: cur = hs[-1]
    cand = [i for i in range(1, len(ps)) if DATE.search(ps[i]) or start_day[i]]
    for i in sorted(rng.sample(cand, 2)):
        t = ps[i]; got = 0
        segs = re.split(r'(?=\d{2}/\d{2}/\d{2}\s+· NIFTY)', t); day = start_day[i]
        if TROW.search(t):   # card page: card header + T rows of that card
            heads = [c for c in CARD.finditer(t) if not re.match(r'[A-Z0-9&\-]', t[c.start() - 1:c.start()] or ' ')]
            for hi, c in enumerate(heads):
                cm_ = t[c.start(): heads[hi + 1].start() if hi + 1 < len(heads) else len(t)]
                sym = c.group(1)
                for o in OPT.finditer(cm_):
                    if got >= 1: break
                    s2, dd, mon, yy, typ, k, prev, close = o.groups(); exp = f"{yy}-{MON[mon]:02d}-{int(dd):02d}"; iso = f"20{c.group(4)}-{c.group(3)}-{c.group(2)}"
                    rv = raw_opt(s2, iso, exp, typ, float(k.replace(',', ''))); pv = float(close.replace(',', ''))
                    okk = rv is not None and abs(rv - pv) < 0.006; tot += 1; bad += not okk; got += 1
                    L.append(f"| {f} | {i + 1} | {s2} {typ} {k} close {iso} (card) | {pv:.2f} | {rv if rv is not None else '—'} | {'✅' if okk else '❌'} |")
                for tr in TROW.finditer(cm_):
                    if got >= 3: break
                    iso = f"20{tr.group(4)}-{tr.group(3)}-{tr.group(2)}"; v = float(tr.group(5)); rv = raw_pct(sym, iso)
                    if rv is None: continue
                    okk = abs(rv - v) <= 0.011; tot += 1; bad += not okk; got += 1
                    L.append(f"| {f} | {i + 1} | {sym} T{tr.group(1)} % {iso} (card) | {v:+.2f} | {rv:+.2f} | {'✅' if okk else '❌'} |")
                if got >= 3: break
            segs = []
        for sgm in segs:
            h = DATE.match(sgm)
            if h: day = h.groups()
            if not day: continue
            iso = f"20{day[2]}-{day[1]}-{day[0]}"
            for o in OPT.finditer(sgm):
                if got >= 1: break
                sym, dd, mon, yy, typ, k, prev, close = o.groups(); exp = f"{yy}-{MON[mon]:02d}-{int(dd):02d}"
                rv = raw_opt(sym, iso, exp, typ, float(k.replace(',', ''))); pv = float(close.replace(',', ''))
                okk = rv is not None and abs(rv - pv) < 0.006; tot += 1; bad += not okk; got += 1
                L.append(f"| {f} | {i + 1} | {sym} {typ} {k} close {iso} | {pv:.2f} | {rv if rv is not None else '—'} | {'✅' if okk else '❌'} |")
            for r in ROW.finditer(sgm):
                if got >= 3: break
                sym, v = r.group(1), float(r.group(2))
                if sym in ('NIFTY', 'RVOL', 'OI', 'CE', 'PE', 'ATM', 'T', 'BIG', 'MOVE', 'VIX'): continue
                rv = raw_pct(sym, iso)
                if rv is None: continue
                okk = abs(rv - v) <= 0.011; tot += 1; bad += not okk; got += 1
                L.append(f"| {f} | {i + 1} | {sym} % {iso} | {v:+.2f} | {rv:+.2f} | {'✅' if okk else '❌'} |")
        if got < 3: L.append(f"| {f} | {i + 1} | only {got} checkable number(s) on this page (card/summary text) | | | ℹ️ |")
L += ['', f"**Total: {tot} numbers, {tot - bad} match, {bad} mismatch.**", '', 'Stock % = (CLOSE_PRICE / PREV_CLOSE − 1) × 100 from sec_bhavdata_full (EQ). Option = ClsPric from the FO UDiFF zip of that day.']
open(os.path.join(ROOT, 'reports', 's3', 'bigmove12', 'CHECK.md'), 'w', encoding='utf8').write('\n'.join(L)); print(tot, bad)
