"""Buy three OTM calls and three OTM puts at today's close, sell tomorrow.

Python port of bt-btst-otm-grid.js (docs/140). Same data, same strike choice,
same skips, same spread and charge model. research/tests/test_btst_parity.py runs
both and requires identical counts and totals — until that test passes, this file
is a draft, not a measurement.

Run:
    python -m research.btst_otm_grid                 # report
    python -m research.btst_otm_grid --json          # the same JSON the Node --json prints
    python -m research.btst_otm_grid --exit=close --otm=1,2,3
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from datetime import date as _date

from .bhav import BHAV_DIR, leg, list_bhav_files, load_day
from .charges import round_trip_charges
from .jsnum import js_key, js_round, js_to_fixed

SKIP_KEYS = ('noDay', 'expiryChanged', 'legMissing', 'illiquid', 'noLot', 'badUnderlying')


def otm_strike(spot, typ, p, step):
    """Nearest strike to spot × (1 ± p%), never at or inside the money."""
    target = spot * (1 + p / 100) if typ == 'CE' else spot * (1 - p / 100)
    k = js_round(target / step) * step
    if typ == 'CE' and k <= spot:
        k += step
    if typ == 'PE' and k >= spot:
        k -= step
    return k


def _dte(near_exp, trade_date):
    try:
        return js_round((_date.fromisoformat(near_exp) - _date.fromisoformat(trade_date)).days)
    except (TypeError, ValueError):
        return math.nan


def _bucket(dte):
    # The same chain as the Node script, including where NaN lands.
    return '0-1' if dte <= 1 else '2-3' if dte <= 3 else '4-7' if dte <= 7 else '8+'


def build_rows(otm=(0.5, 1.0, 1.5), step=50, exit='open', min_oi=0, min_prem=0.05,
               nominal_lot=75, bhav_dir=BHAV_DIR):
    files = list_bhav_files(bhav_dir)
    rows = []
    skips = {k: 0 for k in SKIP_KEYS}

    prev = None
    for f in files:
        try:
            day = load_day(bhav_dir / f)
        except Exception:
            day = None
        if day is None:
            skips['noDay'] += 1
            prev = None
            continue

        today, prev = prev, day
        if today is None:
            continue

        # The same contracts on both days, or it is not one position.
        if today.near_exp != day.near_exp:
            skips['expiryChanged'] += 1
            continue

        # Data-quality gate: a missing underlying close is excluded AND counted.
        if not (today.underlying > 0) or not (day.underlying > 0):
            skips['badUnderlying'] += 1
            continue

        has_lot = bool(today.lot)
        if not has_lot:
            skips['noLot'] += 1

        spot = today.underlying
        legs = []
        bad = None
        for p in otm:
            for typ in ('CE', 'PE'):
                strike = otm_strike(spot, typ, p, step)
                entry = leg(today, typ, strike)
                exit_leg = leg(day, typ, strike)
                if entry is None or exit_leg is None:
                    bad = 'legMissing'
                    break
                if entry.c < min_prem:
                    bad = 'illiquid'
                    break
                if min_oi > 0 and not (entry.oi >= min_oi):
                    bad = 'illiquid'
                    break
                legs.append((entry.c, exit_leg.o if exit == 'open' else exit_leg.c))
            if bad:
                break
        if bad:
            skips[bad] += 1
            continue

        lot = today.lot or nominal_lot
        # A plain loop, not sum(): since Python 3.12 sum() compensates float error,
        # which is more accurate and therefore NOT what Array.reduce computes.
        t_in = 0
        t_out = 0
        for entry_c, exit_px in legs:
            t_in += entry_c
            t_out += exit_px
        rows.append({
            'date': today.date,
            'lot': lot,
            'has_lot': has_lot,
            'dte': _dte(today.near_exp, today.date),
            'n_legs': len(legs),
            'legs': legs,
            'gross_entry': t_in * lot,
            'gross_exit': t_out * lot,
            'move_pct': 100 * (day.underlying - spot) / spot,
        })
    return files, rows, skips


def score(rows, spread_pct):
    """Half-spread on BOTH ends (buy the ask, sell the bid) plus real charges."""
    s = spread_pct / 100
    wins = 0
    total_cost = 0
    total_net = 0
    nets = []
    for r in rows:
        cost = r['gross_entry'] * (1 + s)
        proceeds = r['gross_exit'] * (1 - s)
        # Per leg: six legs are twelve orders and pay six pairs of flat brokerage.
        charges = 0
        for entry_c, exit_px in r['legs']:
            charges += round_trip_charges(entry_c, exit_px, r['lot'])['total']
        net = proceeds - cost - charges
        nets.append(net)
        total_cost += cost
        total_net += net
        if net > 0:
            wins += 1
    return {'n': len(rows), 'wins': wins, 'total_net': total_net, 'total_cost': total_cost, 'nets': nets}


def run(otm=(0.5, 1.0, 1.5), step=50, exit='open', spreads=(0, 2, 5), min_oi=0,
        min_prem=0.05, nominal_lot=75, bhav_dir=BHAV_DIR):
    """Everything the Node `--json` output carries, under the same keys."""
    files, rows, skips = build_rows(otm, step, exit, min_oi, min_prem, nominal_lot, bhav_dir)
    with_lot = [r for r in rows if r['has_lot']]

    def pick(sc):
        return {'n': sc['n'], 'wins': sc['wins'],
                'totalNet': js_to_fixed(sc['total_net'], 6),
                'totalCost': js_to_fixed(sc['total_cost'], 6)}

    by_dte = {}
    for k in ('0-1', '2-3', '4-7', '8+'):
        lst = [r for r in rows if _bucket(r['dte']) == k]
        if lst:
            by_dte[k] = pick(score(lst, 2))

    return {
        'params': {'otm': list(otm), 'step': step, 'exit': exit, 'spreads': list(spreads),
                   'minOi': min_oi, 'minPrem': min_prem, 'nominalLot': nominal_lot},
        'files': len(files),
        'usableDays': len(rows),
        'withLotDays': len(with_lot),
        'skips': skips,
        'all': {js_key(sp): pick(score(rows, sp)) for sp in spreads},
        'withLot': {js_key(sp): pick(score(with_lot, sp)) for sp in spreads},
        'byDte2pct': by_dte,
        'firstDate': rows[0]['date'] if rows else None,
        'lastDate': rows[-1]['date'] if rows else None,
    }


def _quantile(sorted_vals, q):
    if not sorted_vals:
        return math.nan
    i = (len(sorted_vals) - 1) * q
    lo, hi = math.floor(i), math.ceil(i)
    return sorted_vals[lo] if lo == hi else sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (i - lo)


def report(result_rows, files, skips, spreads, otm, step, exit):
    out = []
    p = out.append
    with_lot = [r for r in result_rows if r['has_lot']]
    p('')
    p('=== BTST 3x3 OTM GRID (Python port of bt-btst-otm-grid.js) ===')
    p('')
    p(f'data        : {len(files)} bhavcopy files, {files[0] if files else "-"} -> {files[-1] if files else "-"}')
    p(f'OTM legs    : {", ".join(f"{x:g}%" for x in otm)} either side of spot, snapped to {step:g}')
    p('entry       : close of day T   (simultaneous - not look-ahead)')
    p(f'exit        : {exit} of day T+1')
    p(f'usable days : {len(result_rows)}   (real contract size on {len(with_lot)})')
    p('skipped     : ' + ' | '.join(f'{k} {v}' for k, v in skips.items()))
    p('')
    p('WIN RATE, FULL SAMPLE (independent of contract size)')
    p('half-spread      n    win%   return on premium paid')
    for sp in spreads:
        sc = score(result_rows, sp)
        win = 100 * sc['wins'] / sc['n'] if sc['n'] else math.nan
        roc = 100 * sc['total_net'] / sc['total_cost'] if sc['total_cost'] else math.nan
        p(f'{sp:>9g}%  {sc["n"]:>5}  {win:>6.1f}  {roc:>21.1f}%')
    p('')
    p('RUPEE FIGURES, ONLY DAYS WITH A REAL CONTRACT SIZE (separate population)')
    p('half-spread      n    win%    mean Rs  median Rs     p10 Rs     p90 Rs')
    for sp in spreads:
        sc = score(with_lot, sp)
        nets = sorted(sc['nets'])
        win = 100 * sc['wins'] / sc['n'] if sc['n'] else math.nan
        mean = sc['total_net'] / sc['n'] if sc['n'] else math.nan
        p(f'{sp:>9g}%  {sc["n"]:>5}  {win:>6.1f}  {mean:>9.0f}  {_quantile(nets, 0.5):>9.0f}  '
          f'{_quantile(nets, 0.1):>9.0f}  {_quantile(nets, 0.9):>9.0f}')
    p('')
    p('A bhavcopy close is a settlement print, not a fill. The 0% row is an upper bound nobody can trade.')
    return '\n'.join(out)


def _nums(s):
    return tuple(float(x) for x in s.split(','))


def main(argv=None):
    from .cli import safe_stdout
    safe_stdout()
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--otm', default='0.5,1.0,1.5')
    ap.add_argument('--step', type=float, default=50)
    ap.add_argument('--exit', choices=('open', 'close'), default='open')
    ap.add_argument('--spreads', default='0,2,5')
    ap.add_argument('--minOi', type=float, default=0)
    ap.add_argument('--minPrem', type=float, default=0.05)
    ap.add_argument('--nominalLot', type=float, default=75)
    ap.add_argument('--json', action='store_true')
    a = ap.parse_args(argv)

    otm, spreads = _nums(a.otm), _nums(a.spreads)
    step = int(a.step) if float(a.step).is_integer() else a.step
    nominal_lot = int(a.nominalLot) if float(a.nominalLot).is_integer() else a.nominalLot
    if a.json:
        print(json.dumps(run(otm, step, a.exit, spreads, a.minOi, a.minPrem, nominal_lot)))
        return 0
    files, rows, skips = build_rows(otm, step, a.exit, a.minOi, a.minPrem, nominal_lot)
    print(report(rows, files, skips, spreads, otm, step, a.exit))
    return 0


if __name__ == '__main__':
    sys.exit(main())
