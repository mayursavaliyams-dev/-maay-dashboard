"""move8 - check the press-reported % moves quoted in the two news research reports against NSE closes.
Panel (data-s3/move8/panel2012.parquet) holds only that day's F&O stocks, so 'found' also proves F&O membership.
Shows T-1, T, T+1 close-to-close (NSE prevClose) so an off-by-one press date is visible. Offline."""
import os
import pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
P = pd.read_parquet(os.path.join(ROOT, 'data-s3', 'move8', 'panel2012.parquet'))
days = sorted(P.date.unique()); di = {d: i for i, d in enumerate(days)}
EX = [  # symbol at that time, press date, reported %, what
    ('IDEA', '2019-10-25', -27, 'SC AGR verdict (24-Oct-2019)'), ('IDEA', '2021-09-16', 27.93, 'Cabinet telecom package'), ('IDEA', '2024-09-19', -22.4, 'SC curative rejected (intraday)'),
    ('IDEA', '2025-10-27', 10, 'SC lets Centre reconsider AGR'), ('IDEA', '2025-10-30', -12, 'written order narrower'), ('IDEA', '2025-11-03', 10, 'SC clarification'),
    ('ADANIENT', '2023-02-01', -28.45, 'FPO withdrawn'), ('ADANIENT', '2024-01-03', 9, 'SC Hindenburg verdict'), ('ADANIENT', '2024-11-21', -22, 'US indictment'), ('ADANIGREEN', '2024-11-21', -19, 'US indictment'),
    ('ONGC', '2022-07-01', -13.4, 'windfall tax'), ('RELIANCE', '2022-07-01', -7.14, 'windfall tax'),
    ('JINDALSTEL', '2022-05-23', -17.4, 'steel export duty'), ('JSWSTEEL', '2022-05-23', -13.2, 'steel export duty'), ('TATASTEEL', '2022-05-23', -12.53, 'steel export duty'),
    ('PAYTM', '2024-02-01', -20, 'RBI Paytm Payments Bank'), ('IIFL', '2024-03-05', -20, 'RBI gold-loan halt'), ('KOTAKBANK', '2024-04-25', -10.9, 'RBI onboarding ban'),
    ('NUVAMA', '2025-07-04', -11, 'SEBI Jane Street order'), ('BSE', '2025-07-04', -7, 'SEBI Jane Street order'), ('ANGELONE', '2025-07-04', -7, 'SEBI Jane Street order'),
    ('GRANULES', '2024-12-03', -9.99, 'USFDA OAI'), ('AUROPHARMA', '2024-08-16', -6.4, 'USFDA warning letter'),
    ('YESBANK', '2018-09-21', -34, 'RBI cut CEO tenure (intraday)'), ('YESBANK', '2018-11-28', -12, 'Moodys downgrade'), ('YESBANK', '2020-03-06', -56, 'RBI moratorium'),
    ('ZEEL', '2019-01-25', -27, 'pledge / promoter crisis'), ('ZEEL', '2024-01-23', -30.5, 'Sony merger ended'), ('INDUSINDBK', '2025-03-11', -20, 'derivative accounting gap'),
    ('VEDL', '2020-10-12', -10, 'delisting failed'), ('INFY', '2017-08-18', -9.6, 'CEO Sikka resigned'), ('INFY', '2023-04-17', -11, 'weak FY24 guidance'), ('INFY', '2026-06-19', -8, 'Accenture guidance cut'),
    ('MARUTI', '2012-07-19', -8.9, 'Manesar riot'), ('HDFC', '2022-04-04', 13.5, 'HDFC merger (intraday)'), ('HDFCBANK', '2022-04-04', 9.6, 'HDFC merger (intraday)'),
    ('BANDHANBNK', '2018-10-01', -20, 'RBI branch ban'), ('RBLBANK', '2021-12-27', -20, 'RBI director, CEO leave (intraday)'),
    ('RANBAXY', '2013-09-16', -30.27, 'USFDA import alert'), ('DRREDDY', '2015-11-06', -14.65, 'USFDA warning letter'), ('DIVISLAB', '2017-03-21', -20, 'USFDA import alert'),
    ('JINDALSTEL', '2014-09-24', -13, 'SC coal blocks'), ('HINDALCO', '2014-09-24', -4.3, 'SC coal blocks'), ('RELINFRA', '2024-04-10', -20, 'SC DMRC award set aside'),
    ('DELTACORP', '2023-07-12', -20, 'GST 28% online gaming'), ('DELTACORP', '2023-09-25', -18.4, 'GST demand'), ('ZEEL', '2026-08-03', -13, 'SEBI final order'),
    ('ITC', '2026-01-01', -9.7, 'cigarette excise'), ('BSE', '2026-02-01', -8.1, 'STT hike (Budget Sunday)'), ('ANGELONE', '2026-02-01', -8.6, 'STT hike'),
    ('MFSL', '2026-09-24', -10, 'IRDAI commission draft (intraday)'), ('ICICIPRULI', '2026-09-24', -7.62, 'IRDAI draft'), ('HDFCLIFE', '2026-09-24', -6.75, 'IRDAI draft'), ('POLICYBZR', '2026-09-24', -36, 'single source'),
    ('INDIGO', '2026-03-09', -7.57, 'Brent +26% (intraday)'), ('M&M', '2025-09-04', 7.76, 'GST auto cut'),
    ('APLAPOLLO', '2026-11-23', -21.29, 'acquisition (own data)'), ('IDFCFIRSTB', '2026-02-23', -16.13, 'forensic auditor (own data)'),
]
idx = P.set_index(['date', 'sym']).ret
def r(sym, i):
    if i is None or i < 0 or i >= len(days): return None
    v = idx.get((days[i], sym)); return None if v is None else round(float(v), 2)
out = []
for sym, d, rep, what in EX:
    if d in di: i, note = di[d], ''
    else:
        nxt = [x for x in days if x >= d]; i = di[nxt[0]] if nxt else None
        note = f"{d} સત્ર નથી → પછીનું સત્ર {nxt[0] if nxt else '—'}"
    t, a, b = r(sym, i), r(sym, None if i is None else i - 1), r(sym, None if i is None else i + 1)
    if t is None: verdict = 'F&O panel માં નથી'
    elif abs(t - rep) <= 1.0: verdict = 'મળે છે ✅'
    elif abs(t) >= 7 and (t > 0) == (rep > 0): verdict = '7%+ સાચું, આંકડો અલગ ⚠️'
    elif (t > 0) == (rep > 0): verdict = 'બંધ ભાવે 7% થી ઓછું ❌'
    else: verdict = 'દિશા/તારીખ મેળ નથી ❌'
    out.append({'symbol': sym, 'date': d, 'event': what, 'reportedPct': rep, 'nseClosePct_T': t, 'T-1': a, 'T+1': b, 'verdict': verdict, 'note': note})
O = pd.DataFrame(out)
O.to_csv(os.path.join(ROOT, 'data-s3', 'move8', 'verify_examples.csv'), index=False, encoding='utf-8-sig')
f = lambda v: '—' if v is None or v != v else f'{v:+.2f}%'
L = ['# સમાચાર ઉદાહરણો — NSE બંધ ભાવ સાથે ચકાસણી', '',
     'સ્ત્રોત: NSE cash bhavcopy (close ÷ NSE prevClose). Panel માં ફક્ત એ દિવસના F&O શેર છે, એટલે "મળ્યો" = એ દિવસે F&O માં હતો. ±1 ટકા-પોઇન્ટ સુધી = મળે છે.', '',
     '| શેર | તારીખ | ઘટના | છાપામાં % | NSE બંધ % (T) | T-1 | T+1 | ચુકાદો |', '|---|---|---|---|---|---|---|---|']
for x in out:
    L.append(f"| {x['symbol']} | {x['date']} | {x['event']}{' · ' + x['note'] if x['note'] else ''} | {x['reportedPct']:+}% | {f(x['nseClosePct_T'])} | {f(x['T-1'])} | {f(x['T+1'])} | {x['verdict']} |")
L += ['', 'સાર: ' + ', '.join(f'{k} {v}' for k, v in O.verdict.value_counts().items())]
os.makedirs(os.path.join(ROOT, 'reports', 's3', 'move8'), exist_ok=True)
open(os.path.join(ROOT, 'reports', 's3', 'move8', 'VERIFY-EXAMPLES.md'), 'w', encoding='utf8').write('\n'.join(L))
print(O.verdict.value_counts().to_string())
