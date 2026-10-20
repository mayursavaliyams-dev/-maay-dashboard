#!/usr/bin/env python
"""
backtest-s3/lake/build_l1.py — DATA LAKE L1 (data-s3/lake/DATA-LAKE.md §3): raw NSE files → Parquet, one schema across
the legacy (< 2024-07-08) and UDiFF eras. Raw prices, no fills (missing = NULL), every row carries `src`.
Read-only on raw/ and bt-data/. 0 network.

  python backtest-s3/lake/build_l1.py --tables fo,cash,poi,ban,daily [--years 2012,2013]

Measured readings (2026-10-15), fixed here:
  - UDiFF TtlTradgVol = CONTRACTS (NIFTY FUT 2025-09-01: 52,140 × lot 75 = 3.91 M units = value ÷ close) → contracts;
    UDiFF TtlTrfVal is in ₹ → value_lakh = ÷ 1e5 (legacy VAL_INLAKH is already lakh).
  - legacy lot is not published → lot_inferred = value_lakh·1e5 ÷ (contracts × settle) on FUTURES rows, the
    contract-weighted median of the day; snapped to a multiple of 25 when within 2 % (NIFTY 49.8 → 50, RELIANCE 246.8 →
    250), else the rounded integer; lot_src 'inferred'. UDiFF NewBrdLotQty → lot_src 'stated'.
"""
import argparse, csv, glob, io, json, os, re, zipfile, gzip, datetime as dt
import pyarrow as pa, pyarrow.parquet as pq

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
RAW = os.path.join(ROOT, 'data-s3', 'lake', 'raw')
OUT = os.path.join(ROOT, 'data-s3', 'lake', 'parquet')
BT = os.path.join(ROOT, 'bt-data')
MON = {m: i + 1 for i, m in enumerate(['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'])}

def num(v):
    try:
        x = float(str(v).strip())
        return x if x == x else None
    except Exception:
        return None

def iso_legacy(s):  # 25-Jan-2012 / 02-JAN-2012
    s = s.strip(); d, m, y = s.split('-'); return f"{y}-{MON[m.upper()[:3]]:02d}-{int(d):02d}"

def read_zip_csv(path):
    with zipfile.ZipFile(path) as z:
        return z.read(z.namelist()[0]).decode('utf-8', 'replace').splitlines()

def date_of(fname):
    m = re.search(r'(\d{2})([A-Z]{3})(\d{4})bhav', fname)
    if m: return f"{m.group(3)}-{MON[m.group(2)]:02d}-{m.group(1)}"
    m = re.search(r'_(\d{8})_F_', fname)
    if m: s = m.group(1); return f"{s[:4]}-{s[4:6]}-{s[6:]}"
    m = re.search(r'(\d{2})(\d{2})(\d{4})\.(csv|DAT)$', fname)
    if m: return f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
    return None

def write(table, year, cols):
    d = os.path.join(OUT, table, f'year={year}'); os.makedirs(d, exist_ok=True)
    pq.write_table(pa.table(cols), os.path.join(d, 'part.parquet'), compression='zstd')

def snap_lot(x):
    if x is None or x <= 0: return None
    m = round(x / 25) * 25
    return int(m) if m > 0 and abs(m - x) / x <= 0.02 else int(round(x))

S, F, I = pa.string(), pa.float64(), pa.int64()
FUT_SCHEMA = pa.schema([('date', S), ('sym', S), ('instrument', S), ('expiry', S), ('open', F), ('high', F), ('low', F), ('close', F), ('settle', F), ('oi', F), ('chg_oi', F), ('contracts', F), ('value_lakh', F), ('lot', I), ('lot_src', S), ('src', S)])
OPT_SCHEMA = pa.schema([('date', S), ('sym', S), ('instrument', S), ('expiry', S), ('strike', F), ('type', S), ('open', F), ('high', F), ('low', F), ('close', F), ('settle', F), ('oi', F), ('chg_oi', F), ('contracts', F), ('value_lakh', F), ('underlying', F), ('src', S)])

class DayWriter:
    """One row group per session file, so a year (opt_daily 2020: ~1 crore rows) never sits in Python lists at once.
    Written to part.parquet.tmp and renamed at close → a killed build never leaves a half part.parquet."""
    def __init__(self, table, year, schema):
        self.dir = os.path.join(OUT, table, f'year={year}'); self.schema = schema; self.w = None; self.rows = 0
    def add(self, cols):
        if not cols['date']: return
        if self.w is None:
            os.makedirs(self.dir, exist_ok=True); self.w = pq.ParquetWriter(os.path.join(self.dir, 'part.parquet.tmp'), self.schema, compression='zstd')
        self.w.write_table(pa.table(cols, schema=self.schema)); self.rows += len(cols['date'])
    def close(self):
        if self.w is None: return 0
        self.w.close(); os.replace(os.path.join(self.dir, 'part.parquet.tmp'), os.path.join(self.dir, 'part.parquet'))
        return self.rows

# ───────────────────────── F&O ─────────────────────────
def build_fo(year):
    fw, ow = DayWriter('fut_daily', year, FUT_SCHEMA), DayWriter('opt_daily', year, OPT_SCHEMA)
    files = sorted(glob.glob(os.path.join(RAW, 'fo', str(year), '*'))); bad = []
    for f in files:
        fut = {k: [] for k in FUT_SCHEMA.names}
        opt = {k: [] for k in OPT_SCHEMA.names}
        d = date_of(os.path.basename(f)); src = os.path.basename(f)
        rows = list(csv.DictReader(read_zip_csv(f)))
        if not rows: continue
        legacy = 'INSTRUMENT' in rows[0]
        futrows, lots = [], {}
        for r in rows:
            if None in r.values():           # short / broken csv line: counted and printed, never guessed
                bad.append((src, len([v for v in r.values() if v is not None]))); continue
            if legacy:
                ins = r['INSTRUMENT'].strip(); sym = r['SYMBOL'].strip(); exp = iso_legacy(r['EXPIRY_DT'])
                rec = dict(o=num(r['OPEN']), h=num(r['HIGH']), l=num(r['LOW']), c=num(r['CLOSE']), s=num(r['SETTLE_PR']), oi=num(r['OPEN_INT']), coi=num(r['CHG_IN_OI']), n=num(r['CONTRACTS']), v=num(r['VAL_INLAKH']), K=num(r['STRIKE_PR']), t=r['OPTION_TYP'].strip(), u=None, lot=None)
            else:
                tp = r['FinInstrmTp'].strip(); ins = {'STF': 'FUTSTK', 'IDF': 'FUTIDX', 'STO': 'OPTSTK', 'IDO': 'OPTIDX'}.get(tp, tp); sym = r['TckrSymb'].strip(); exp = r['XpryDt'].strip()
                val = num(r['TtlTrfVal'])
                rec = dict(o=num(r['OpnPric']), h=num(r['HghPric']), l=num(r['LwPric']), c=num(r['ClsPric']), s=num(r['SttlmPric']), oi=num(r['OpnIntrst']), coi=num(r['ChngInOpnIntrst']), n=num(r['TtlTradgVol']), v=(val / 1e5 if val is not None else None), K=num(r['StrkPric']), t=(r['OptnTp'] or '').strip(), u=num(r['UndrlygPric']), lot=num(r['NewBrdLotQty']))
            if ins in ('FUTSTK', 'FUTIDX'):
                futrows.append((sym, ins, exp, rec))
                if legacy and rec['n'] and rec['v'] and rec['s']: lots.setdefault(sym, []).append((rec['v'] * 1e5 / (rec['n'] * rec['s']), rec['n']))
            elif ins in ('OPTSTK', 'OPTIDX'):
                for k, v in (('date', d), ('sym', sym), ('instrument', ins), ('expiry', exp), ('strike', rec['K']), ('type', rec['t']), ('open', rec['o']), ('high', rec['h']), ('low', rec['l']), ('close', rec['c']), ('settle', rec['s']), ('oi', rec['oi']), ('chg_oi', rec['coi']), ('contracts', rec['n']), ('value_lakh', rec['v']), ('underlying', rec['u']), ('src', src)):
                    opt[k].append(v)
        inferred = {}
        for sym, arr in lots.items():          # contract-weighted median of the day
            arr.sort(); tot = sum(w for _, w in arr); acc = 0
            for x, w in arr:
                acc += w
                if acc >= tot / 2: inferred[sym] = snap_lot(x); break
        for sym, ins, exp, rec in futrows:
            lot, lsrc = (int(rec['lot']), 'stated') if rec['lot'] else (inferred.get(sym), 'inferred' if inferred.get(sym) else None)
            for k, v in (('date', d), ('sym', sym), ('instrument', ins), ('expiry', exp), ('open', rec['o']), ('high', rec['h']), ('low', rec['l']), ('close', rec['c']), ('settle', rec['s']), ('oi', rec['oi']), ('chg_oi', rec['coi']), ('contracts', rec['n']), ('value_lakh', rec['v']), ('lot', lot), ('lot_src', lsrc), ('src', src)):
                fut[k].append(v)
        fw.add(fut); ow.add(opt)
    if bad: print(year, 'fo broken csv lines skipped', len(bad), bad[:5], flush=True)
    return len(files), fw.close(), ow.close()

# ───────────────────────── cash (raw 2012-01 → 2014-08, bt-data/bhav-equity after) ─────────────────────────
def build_cash(year):
    c = {k: [] for k in ['date', 'sym', 'series', 'open', 'high', 'low', 'close', 'prev_close', 'volume', 'turnover', 'trades', 'deliv_qty', 'deliv_pct', 'src']}
    deliv = {}
    for f in sorted(glob.glob(os.path.join(RAW, 'mto', str(year), '*.DAT'))):
        d = date_of(os.path.basename(f))
        for line in open(f, encoding='utf-8', errors='replace'):
            p = [x.strip() for x in line.split(',')]
            if len(p) >= 7 and p[0] == '20' and p[3] == 'EQ': deliv[(d, p[2])] = (num(p[5]), num(p[6]))
    seen = set()
    for f in sorted(glob.glob(os.path.join(RAW, 'cm', str(year), '*'))):
        d = date_of(os.path.basename(f)); src = os.path.basename(f)
        for r in csv.DictReader(read_zip_csv(f)):
            ser = (r.get('SERIES') or r.get('SctySrs') or '').strip()
            if ser != 'EQ': continue
            sym = (r.get('SYMBOL') or r.get('TckrSymb')).strip()
            dq = deliv.get((d, sym), (None, None))
            vals = (d, sym, ser, num(r.get('OPEN') or r.get('OpnPric')), num(r.get('HIGH') or r.get('HghPric')), num(r.get('LOW') or r.get('LwPric')), num(r.get('CLOSE') or r.get('ClsPric')), num(r.get('PREVCLOSE') or r.get('PrvsClsgPric')),
                    num(r.get('TOTTRDQTY') or r.get('TtlTradgVol')), num(r.get('TOTTRDVAL') or r.get('TtlTrfVal')), num(r.get('TOTALTRADES') or r.get('TtlNbOfTxsExctd')), dq[0], dq[1], src)
            for k, v in zip(c.keys(), vals): c[k].append(v)
            seen.add(d)
    # bt-data/bhav-equity (S1's parse of the same NSE files) for sessions with no raw cm file
    for f in sorted(glob.glob(os.path.join(BT, 'bhav-equity', f'eq-{year}*.csv.gz'))):
        d = f"{os.path.basename(f)[3:7]}-{os.path.basename(f)[7:9]}-{os.path.basename(f)[9:11]}"
        if d in seen: continue
        with gzip.open(f, 'rt') as g:
            for r in csv.DictReader(g):
                vals = (r['date'], r['sym'], 'EQ', num(r['open']), num(r['high']), num(r['low']), num(r['close']), num(r['prevClose']), num(r['vol']), num(r['turnover']), num(r['trades']), num(r['delivQty']), num(r['delivPct']), 'bt-data/bhav-equity/' + os.path.basename(f))
                for k, v in zip(c.keys(), vals): c[k].append(v)
    if c['date']: write('cash_daily', year, c)
    return len(c['date'])

# ───────────────────────── participant OI, ban list ─────────────────────────
POI_ROWS = ('CLIENT', 'DII', 'FII', 'PRO', 'TOTAL')

def build_poi(year):
    cols = None; out = None; hdr = None; nohdr = []
    for f in sorted(glob.glob(os.path.join(RAW, 'poi', str(year), '*.csv'))):
        d = date_of(os.path.basename(f)); lines = open(f, encoding='utf-8', errors='replace').read().splitlines()
        hdr_i = next((i for i, l in enumerate(lines) if l.upper().startswith('CLIENT TYPE') or l.upper().startswith('CLIENT_TYPE')), None)
        if hdr_i is None:
            # measured 2014-02-24: title line, then the data rows with NO header line. Read it with the header of the
            # same year's earlier file only when the first data row has exactly that many cells; else skip + print.
            row_i = next((i for i, l in enumerate(lines) if l.split(',')[0].strip().strip('"').upper() in POI_ROWS), None)
            if hdr is None or row_i is None or len([x for x in lines[row_i].split(',') if x.strip()]) != len(hdr):
                print(year, 'poi no header, skipped', os.path.basename(f), flush=True); continue
            hdr_i = row_i - 1; nohdr.append(d)
        else: hdr = [h.strip().strip('"') for h in lines[hdr_i].split(',') if h.strip()]
        if out is None: cols = ['date', 'client_type'] + [re.sub(r'[^a-z0-9]+', '_', h.lower()).strip('_') for h in hdr[1:]] + ['src']; out = {k: [] for k in cols}
        for l in lines[hdr_i + 1:]:
            p = [x.strip().strip('"') for x in l.split(',')]
            if not p or not p[0]: continue
            row = [d, p[0]] + [num(x) for x in p[1:len(hdr)]] + [os.path.basename(f)]
            for k, v in zip(cols, row + [None] * (len(cols) - len(row))): out[k].append(v)
    if nohdr: print(year, 'poi files without a header line read with the year header', nohdr, flush=True)
    if out and out['date']: write('participant_oi', year, out)
    return len(out['date']) if out else 0

def build_ban(year):
    out = {'date': [], 'sym': [], 'src': []}
    for f in sorted(glob.glob(os.path.join(RAW, 'ban', str(year), '*.csv'))):
        d = date_of(os.path.basename(f))
        for l in open(f, encoding='utf-8', errors='replace').read().splitlines()[1:]:
            p = [x.strip() for x in l.split(',')]
            if len(p) >= 2 and p[1]: out['date'].append(d); out['sym'].append(p[1]); out['src'].append(os.path.basename(f))
    write('ban_list', year, out) if out['date'] else None
    return len(out['date'])

# ───────────────────────── index + VIX daily (Dhan, already on disk) ─────────────────────────
def build_daily():
    out = {k: [] for k in ['date', 'sym', 'open', 'high', 'low', 'close', 'src']}
    for f in sorted(glob.glob(os.path.join(ROOT, 'data-s3', 'daily', '*.json.gz'))):
        j = json.load(gzip.open(f, 'rt')); sym = j.get('sym') or os.path.basename(f).split('.')[0]
        for i, t in enumerate(j['t']):
            d = (dt.datetime.fromtimestamp(t, dt.timezone.utc) + dt.timedelta(hours=5, minutes=30)).strftime('%Y-%m-%d')
            for k, v in (('date', d), ('sym', sym), ('open', j['o'][i]), ('high', j['h'][i]), ('low', j['l'][i]), ('close', j['c'][i]), ('src', 'dhan-historical')): out[k].append(v)
    d = os.path.join(OUT, 'index_daily'); os.makedirs(d, exist_ok=True)
    pq.write_table(pa.table(out), os.path.join(d, 'part.parquet'), compression='zstd')
    return len(out['date'])

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--tables', default='fo,cash,poi,ban,daily'); ap.add_argument('--years', default=','.join(str(y) for y in range(2012, 2027)))
    a = ap.parse_args(); T = a.tables.split(','); Y = [int(y) for y in a.years.split(',')]
    if 'daily' in T: print('index/vix daily rows', build_daily())
    for y in Y:
        r = {}
        if 'fo' in T: r['fo(files,fut,opt)'] = build_fo(y)
        if 'cash' in T: r['cash'] = build_cash(y)
        if 'poi' in T: r['poi'] = build_poi(y)
        if 'ban' in T: r['ban'] = build_ban(y)
        print(y, r, flush=True)
