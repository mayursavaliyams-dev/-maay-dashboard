"""move8 controls - NSE announcements for EVERY F&O symbol-year 2021-11 .. 2026-11 (not only years with a >= 8% move),
so overnight critical filings WITHOUT a big move can be counted too. Reuses fetch.py (hard 120 s cap, torn-file safe).
  python backtest-s3/move8/fetch_all_ann.py"""
import os, sys, json, time
import pandas as pd, requests
sys.path.insert(0, os.path.dirname(__file__))
import fetch as F
P = pd.read_parquet(os.path.join(F.ROOT, 'data-s3', 'move8', 'panel2012.parquet'))
P = P[P.date >= '2021-11-01']
pairs = sorted({(s, int(d[:4])) for s, d in zip(P.sym, P.date)})
chain = F.symbol_chain(); F.warm_safe(); n = 0
for sym, y in pairs:
    p = os.path.join(F.RAW, 'ann', f'{sym}_{y}.json')
    if F.ok_file(p): continue
    tried = []
    for q in [sym] + chain(sym):
        j = F.get_json(f'https://www.nseindia.com/api/corporate-announcements?index=equities&symbol={requests.utils.quote(q)}&from_date=01-01-{y}&to_date=31-12-{y}', F.ANN)
        tried.append(q); time.sleep(0.8)
        if not j['ok'] or j['rows']: break
    json.dump({'symbol': sym, 'year': y, 'queried': tried, **j}, open(p, 'w')); n += 1
    if n % 25 == 0: F.log('ann', n, sym, y, len(j.get('rows', [])) if j['ok'] else j['reason'])
F.log('done all-ann', n, 'of', len(pairs)); os._exit(0)
