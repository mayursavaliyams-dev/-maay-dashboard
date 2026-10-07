"""Iron condor vs naked strangle on NIFTY expiry day — port of bt-condor-clean.js.

This measures the structure strangle-engine.js actually runs (otmPct 1.5%, wings
200 points). The strike is chosen from the PRIOR session's close; entry at the
open, exit at the close. No stop, no slippage, daily bars — every omission
flatters the result, and the Node script says so.

research/tests/test_condor_parity.py requires identical counts, totals and
validation figures against `node bt-condor-clean.js --json`.

Run:
    python -m research.condor            # report
    python -m research.condor --json     # the same JSON the Node --json prints
"""
from __future__ import annotations

import argparse
import json
import math
import sys

from . import validate as V
from .charges import round_trip_charges
from .expiry import C, STEP, load_expiry_data, series_of
from .jsnum import js_num, js_round

OTM_PCT = 1.5    # strangle-engine.js:79
WING_PTS = 200   # strangle-engine.js:93
LOT = 65         # NIFTY, instrument-registry.js
N_TRIALS = 4     # naked/condor × weekly/monthly, all reported rather than selected


def num(v):
    """A blank cell is MISSING, not 0.

    bt-condor-clean.js records why: `Number('')` is 0, so a blank CLOSE would price a
    short leg as expiring worthless — a maximum-profit expiry made out of a missing cell.
    """
    if v is None or str(v).strip() == '':
        return None
    n = js_num(v)
    return n if math.isfinite(n) else None


def _px(row):
    return {'open': num(row[C['open']] if C['open'] < len(row) else None),
            'close': num(row[C['close']] if C['close'] < len(row) else None),
            'vol': num(row[C['vol']] if C['vol'] < len(row) else None)}


def _positive(x):
    # `x > 0` in JS is false for null.
    return x is not None and x > 0


def price_one(day, atm, wings):
    """Points per unit for one expiry, or None when it cannot be priced honestly."""
    off = js_round((atm * (OTM_PCT / 100)) / STEP) * STEP
    s_ce, s_pe = day.find(atm + off, 'CE'), day.find(atm - off, 'PE')
    if s_ce is None or s_pe is None:
        return None

    a, b = _px(s_ce), _px(s_pe)
    # A contract that never traded has a carried reference "open", not a price.
    if not a['open'] or not b['open'] or not _positive(a['vol']) or not _positive(b['vol']):
        return None
    if a['close'] is None or b['close'] is None:
        return None

    per_unit = (a['open'] - a['close']) + (b['open'] - b['close'])   # short: collect open, pay close
    credit = a['open'] + b['open']
    charges = (round_trip_charges(a['open'], a['close'], LOT)['total']
               + round_trip_charges(b['open'], b['close'], LOT)['total'])

    capped = None
    if wings:
        l_ce, l_pe = day.find(atm + off + WING_PTS, 'CE'), day.find(atm - off - WING_PTS, 'PE')
        if l_ce is None or l_pe is None:
            return None
        c, d = _px(l_ce), _px(l_pe)
        if not c['open'] or not d['open'] or c['close'] is None or d['close'] is None:
            return None
        per_unit += (c['close'] - c['open']) + (d['close'] - d['open'])   # long: pay open, recover close
        credit -= (c['open'] + d['open'])
        charges += (round_trip_charges(c['open'], c['close'], LOT)['total']
                    + round_trip_charges(d['open'], d['close'], LOT)['total'])
        capped = WING_PTS - credit

    return {'perUnit': per_unit, 'credit': credit, 'charges': charges / LOT, 'capped': capped}


def run(by_date=None):
    if by_date is None:
        by_date = load_expiry_data()
    dates = sorted(by_date)
    expiry_dates = [d for d in dates if by_date[d].settling]
    rows = []
    skipped_no_prev = skipped_no_quote = skipped_no_wings = 0

    for i in range(1, len(dates)):
        day = by_date[dates[i]]
        if not day.settling:
            continue
        prev = by_date.get(dates[i - 1])
        prev_underlying = prev.underlying if prev is not None else None
        # THE ONE LINE THE NODE FILE IS ABOUT: yesterday's close, never today's.
        if prev_underlying is None or not math.isfinite(prev_underlying):
            skipped_no_prev += 1
            continue
        atm = js_round(prev_underlying / STEP) * STEP

        naked = price_one(day, atm, wings=False)
        if naked is None:
            skipped_no_quote += 1
            continue
        condor = price_one(day, atm, wings=True)
        if condor is None:
            skipped_no_wings += 1

        rows.append({
            'date': dates[i],
            'series': series_of(dates[i], expiry_dates),
            'nakedNet': naked['perUnit'] - naked['charges'],
            'condorNet': condor['perUnit'] - condor['charges'] if condor else None,
            'credit': naked['credit'],
            'condorCredit': condor['credit'] if condor else None,
            'capped': condor['capped'] if condor else None,
        })
    return {'rows': rows, 'skippedNoPrev': skipped_no_prev, 'skippedNoQuote': skipped_no_quote,
            'skippedNoWings': skipped_no_wings}


def stat(xs):
    v = [x for x in xs if x is not None and math.isfinite(x)]
    if not v:
        return None
    s = sorted(v)
    total = 0
    for x in v:
        total += x
    wins = 0
    for x in v:
        if x > 0:
            wins += 1
    return {'n': len(v), 'mean': total / len(v), 'median': s[len(s) // 2],
            'win': wins / len(v) * 100, 'worst': s[0], 'best': s[-1]}


def _loop_sum(xs):
    s = 0
    for x in xs:
        s += x
    return s


def summary(result, log=lambda *_: None):
    """The figures `node bt-condor-clean.js --json` prints, under the same keys."""
    rows = result['rows']
    paired = [r for r in rows if r['condorNet'] is not None]
    by_series = {}
    for series in ('weekly', 'monthly'):
        sub = [r for r in rows if r['series'] == series]
        rets = [r['condorNet'] for r in sub if r['condorNet'] is not None and math.isfinite(r['condorNet'])]
        if len(sub) < 4:
            by_series[series] = {'expiries': len(sub), 'tooFew': True}
            continue
        out = V.report(label=f'IRON CONDOR, {series} expiries, hold to close, net of charges',
                       returns=rets, unit='expiry', n_trials=N_TRIALS, log=log,
                       notes=['NO STOP is modelled — the engine carries stopMult 2.0',
                              'NO slippage; entry at the open and exit at the close, both as printed',
                              'the strike comes from the PRIOR session'])
        by_series[series] = {
            'expiries': len(sub), 'n': len(rets),
            'mean': V.mean(rets), 'sd': V.std(rets, True),
            'skew': V.skewness(rets), 'kurt': V.kurtosis(rets),
            'sharpe': out['sharpe'], 't': out['t'], 'psr': out['psr'], 'dsr': out['dsr'],
            'verdict': out['verdict'], 'symmetricDsrMedian': out.get('symmetricDsrMedian'),
            'ladder': [V.deflated_sharpe(rets, k).get('dsr') for k in V.LADDER],
        }

    wings = None
    if paired:
        d_credit = 0
        d_net = 0
        for r in paired:
            d_credit += r['credit'] - r['condorCredit']
            d_net += r['nakedNet'] - r['condorNet']
        wings = {'paired': len(paired), 'dCredit': d_credit / len(paired), 'dNet': d_net / len(paired),
                 'nakedWorst': min(r['nakedNet'] for r in paired),
                 'condorWorst': min(r['condorNet'] for r in paired)}

    return {
        'expiries': len(rows),
        'skippedNoPrev': result['skippedNoPrev'],
        'skippedNoQuote': result['skippedNoQuote'],
        'skippedNoWings': result['skippedNoWings'],
        'weeklyCount': sum(1 for r in rows if r['series'] == 'weekly'),
        'firstDate': rows[0]['date'] if rows else None,
        'lastDate': rows[-1]['date'] if rows else None,
        'sumNakedNet': _loop_sum(r['nakedNet'] for r in rows),
        'sumCondorNet': _loop_sum(r['condorNet'] for r in paired),
        'sumCredit': _loop_sum(r['credit'] for r in rows),
        'naked': stat([r['nakedNet'] for r in rows]),
        'condor': stat([r['condorNet'] for r in rows]),
        'wings': wings,
        'bySeries': by_series,
    }


def main(argv=None):
    from .cli import safe_stdout
    safe_stdout()
    ap = argparse.ArgumentParser(description='Iron condor vs naked strangle, NIFTY expiry day')
    ap.add_argument('--json', action='store_true')
    a = ap.parse_args(argv)
    result = run()
    if a.json:
        print(json.dumps(summary(result)))
        return 0

    print('\n  IRON CONDOR vs NAKED STRANGLE — NIFTY expiry day (Python port of bt-condor-clean.js)')
    print('  strikes from the PRIOR session close; entry at the open, exit at the close')
    print(f'  otmPct {OTM_PCT}%, wings {WING_PTS} points — read off strangle-engine.js\n')
    print(f'  expiries priced : {len(result["rows"])}')
    print(f'  skipped         : {result["skippedNoPrev"]} no prior session, {result["skippedNoQuote"]} unpriced, '
          f'{result["skippedNoWings"]} no wings')
    print(f'\n  {"structure":22}{"n":>5}{"mean":>9}{"median":>9}{"win%":>8}{"worst":>10}{"best":>9}'
          '   (points per unit, net of charges)')
    for label, key in (('NAKED strangle', 'nakedNet'), ('IRON CONDOR', 'condorNet')):
        s = stat([r[key] for r in result['rows']])
        print(f'  {label:22}{s["n"]:>5}{s["mean"]:>9.1f}{s["median"]:>9.1f}{s["win"]:>7.0f}%'
              f'{s["worst"]:>10.0f}{s["best"]:>9.0f}' if s else f'  {label:22}  no data')
    summary(result, log=print)
    return 0


if __name__ == '__main__':
    sys.exit(main())
