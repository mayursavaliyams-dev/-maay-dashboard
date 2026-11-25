"""@test:unit bigmove12 rules (pure) + output invariants on the built files. Run: python test/s3/bigmove12_test.py"""
import os, sys, math, datetime as dt
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'backtest-s3', 'bigmove12'))
import analyze as A
n = 0
def ok(v, m):
    global n; assert v, m; n += 1
# split / bonus parsing -> TECH kinds and factors
ok(A.ca_kind('Face Value Split (Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share') == 'SPLIT', 'split kind')
ok(A.ca_factor('SPLIT', 'Face Value Split (Sub-Division) - From Rs 5/- Per Share To Re 1/- Per Share') == 5, 'KOTAK 5 -> 1 = factor 5')
ok(A.ca_factor('BONUS', 'Bonus 1:2') == 1.5 and A.ca_factor('BONUS', 'Bonus 1:1') == 2, 'bonus a:b = (a+b)/b')
ok(A.ca_kind('Interim Dividend - Rs 5 Per Share') == 'DIVIDEND', 'dividend is TECH too')
# BIG rule
ok(not A.is_big(3.9, None) and not A.is_big(-3.9, 1.9), 'a 3.9% move (option < 2x) is not BIG')
ok(A.is_big(4.0, None) and A.is_big(-4.2, None) and A.is_big(0.5, 2.0), '4% or option 2x is BIG')
ok(not A.is_big(float('nan'), None), 'missing values are not a move')
# option eligibility
ok(not A.eligible(0.90, 500, 500), 'Rs 0.90 previous close is ignored')
ok(not A.eligible(5, 49, 500) and not A.eligible(5, 500, None), '< 50 contracts or unknown previous volume is ignored')
ok(A.eligible(1.0, 50, 50), 'Rs 1.00 and 50/50 contracts qualify')
# IST
ok(A.ist_of_epoch(dt.datetime(2026, 11, 23, 3, 45, tzinfo=dt.timezone.utc).timestamp()) == dt.datetime(2026, 11, 23, 9, 15), 'epoch -> 09:15 IST')
ok(A.parse_ts('22-Nov-2026 18:59:31') == dt.datetime(2026, 11, 22, 18, 59, 31), 'NSE dissemination clock kept as IST, no shift')
ok(A.contract('APLAPOLLO', '2026-12-29', 'PE', 1660.0) == 'APLAPOLLO 29 DEC 2026 PE 1,660.00', 'broker contract format')
# built outputs (skip when not built)
D = A.D
if os.path.exists(os.path.join(D, 'master_moves.csv')):
    import pandas as pd
    m = pd.read_csv(os.path.join(D, 'master_moves.csv')); W = pd.read_parquet(os.path.join(D, 'master_windows.parquet'))
    S = __import__('json').load(open(os.path.join(D, 'sessions.json')))['sessions']
    cams = m[(m.symbol == 'CAMS') & (m.date == '2025-12-05')]
    ok(len(cams) == 1 and 'SPLIT' in str(cams.tech.iloc[0]), 'CAMS split day 05-Dec-2025 tagged TECH')
    ok(not ((m.tech.isna()) & (m.movePct.abs() < 4) & (m.bestMult.fillna(0) < 2)).any(), 'no non-TECH row below both thresholds')
    ok(not (m.bestCEprev.dropna() < 1).any() and not (m.bestPEprev.dropna() < 1).any(), 'no chosen option with previous close < Rs 1')
    past = W[W.day.isna() | (W.day > S[-1])]
    ok(W[W.day > S[-1]].empty and past.reason.fillna('').str.contains('after data end').all(), 'T+k never reads past the data end (null + reason)')
    last = W[(W.date == S[-1]) & (W.k > 0)]
    ok(len(last) == 0 or last.closePct.isna().all(), 'moves on the last session have no future closes')
print(f'bigmove12: {n} checks pass')
