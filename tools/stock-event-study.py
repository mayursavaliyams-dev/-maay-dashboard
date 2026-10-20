"""Offline, retrospective event association; never a trading strategy or causal claim."""
import argparse
import collections
import datetime as dt
import json
import math
import pathlib
import sqlite3
import statistics

LAGS = (2, 3, 5)
HORIZONS = (0, 1, 3, 5)
ANALYSIS_START = '2021-10-20'
ANALYSIS_END = '2026-10-19'


def number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def day(value):
    return str(value or '')[:10]


def canonical_events(events):
    groups = {}
    for event in events:
        event = dict(event)
        for snake, camel in (('event_id', 'id'), ('event_date', 'eventDate'), ('event_at', 'eventAt'),
                             ('source_urls', 'sourceUrls')):
            if camel not in event and snake in event:
                event[camel] = event[snake]
        key = (event.get('symbol'), event.get('eventGroupId') or (event.get('eventDate'), event.get('category')))
        if not key[0] or not event.get('eventDate'):
            raise ValueError('Event requires symbol and eventDate')
        if key not in groups:
            groups[key] = dict(event, sourceUrls=[], duplicateRecords=event.get('duplicateRecords', 0))
        else:
            groups[key]['duplicateRecords'] += 1 + event.get('duplicateRecords', 0)
        for url in event.get('sourceUrls', []) + ([event['sourceUrl']] if event.get('sourceUrl') else []):
            if url not in groups[key]['sourceUrls']:
                groups[key]['sourceUrls'].append(url)
        for field, value in (('relatedRecordIds', event.get('id')), ('relatedTitles', event.get('title')),
                             ('sourceStatuses', event.get('status'))):
            groups[key].setdefault(field, [])
            for retained in list(event.get(field, [])) + [value]:
                if retained is not None and retained not in groups[key][field]:
                    groups[key][field].append(retained)
    return list(groups.values())


def clean_series(rows, fields):
    """Conflicting duplicates are unusable, never silently last-writer-wins."""
    result = {}
    for row in rows:
        key = tuple(row.get(f) for f in fields)
        if key in result and result[key] != row:
            result[key] = None
        elif key not in result:
            result[key] = row
    return result


def has_weekday_hole(dates):
    for left, right in zip(dates, dates[1:]):
        cursor = dt.date.fromisoformat(left) + dt.timedelta(days=1)
        while cursor < dt.date.fromisoformat(right):
            if cursor.weekday() < 5:
                return True
            cursor += dt.timedelta(days=1)
    return False


def prepare_options(options, actions=None, special_sessions=None):
    if isinstance(options, dict):
        return options
    by_date = collections.defaultdict(list)
    for row in options:
        if row.get('option_type') == 'CE':
            by_date[row['date']].append(row)
    return dict(by_date=by_date, exact=clean_series(options, ('date', 'expiry', 'strike', 'option_type')),
                actions=actions or [], special_sessions=special_sessions or [])


def evaluate_signal(options, sessions, index, verified_calendar=False):
    date = sessions[index]
    prepared = prepare_options(options)
    candidates = prepared['by_date'].get(date, [])
    by_key = prepared['exact']
    special = [d for d in sessions[max(0, index-20):index+1] if d in prepared.get('special_sessions', [])]
    results = []
    seen = set()
    for row in candidates:
        identity = (row.get('expiry'), row.get('strike'), 'CE')
        if identity in seen:
            continue
        seen.add(identity)
        item = dict(expiry=identity[0], strike=identity[1], option_type='CE', date=date,
                    status='MISSING', reasons=[], oiChangePct=None, volumeRatio=None, baselineCount=0,
                    oiUnit='shares', volumeUnit='contracts', source_id=row.get('source_id'),
                    coverage=row.get('coverage', 'UNKNOWN'))
        if not identity[0] or not number(identity[1]) or identity[0] < date:
            item['reasons'].append('INVALID_CONTRACT')
        current = by_key.get((date,) + identity)
        previous = by_key.get((sessions[index-1],) + identity) if index else None
        item.update(previousOiDate=sessions[index-1] if index else None,
                    previousOi=previous.get('oi') if previous else None,
                    currentOi=current.get('oi') if current else None,
                    currentVolume=current.get('volume') if current else None,
                    previousOiSourceId=previous.get('source_id') if previous else None)
        if current is None or previous is None:
            item['reasons'].append('MISSING_OR_CONFLICTING_PREVIOUS_SESSION')
        if row.get('identity_quality') not in (None, 'EXACT') or row.get('coverage') in ('ROLLED', 'PARTIAL_INTRADAY'):
            item['reasons'].append('UNVERIFIED_EXACT_DAILY_CONTRACT')
        prior_days = sessions[max(0, index-20):index]
        crossed_actions = [a for a in prepared.get('actions', []) if
                           prior_days and prior_days[0] < a['effectiveDate'] <= date]
        if crossed_actions:
            item['reasons'].append('CORPORATE_ACTION_BASELINE_DISCONTINUITY')
            item['corporateActions'] = crossed_actions
        if not verified_calendar and has_weekday_hole(prior_days + [date]):
            item['reasons'].append('UNVERIFIED_CALENDAR_GAP')
        volumes = []
        item['volumeBaselineObservations'] = []
        for prior_day in prior_days:
            prior = by_key.get((prior_day,) + identity)
            if prior and number(prior.get('volume')) and prior['volume'] >= 0:
                volumes.append(prior['volume'])
                item['volumeBaselineObservations'].append(dict(date=prior_day, volume=prior['volume'],
                                                               source_id=prior.get('source_id')))
        item['volumeBaselineDates'] = [r['date'] for r in item['volumeBaselineObservations']]
        item['baselineCount'] = len(volumes)
        baseline = statistics.median(volumes) if volumes else None
        item['baselineVolumeMedian'] = baseline
        if len(volumes) < 10:
            item['reasons'].append('INSUFFICIENT_VOLUME_BASELINE')
        if not number(baseline) or baseline <= 0:
            item['reasons'].append('ZERO_OR_MISSING_VOLUME_BASELINE')
        if previous and (not number(previous.get('oi')) or previous['oi'] <= 0):
            item['reasons'].append('ZERO_OR_MISSING_PREVIOUS_OI')
        if current and (not number(current.get('oi')) or current['oi'] < 0 or not number(current.get('volume')) or current['volume'] < 0):
            item['reasons'].append('MISSING_CURRENT_OI_VOLUME')
        if not item['reasons']:
            item['oiChangePct'] = (current['oi'] / previous['oi'] - 1) * 100
            item['volumeRatio'] = current['volume'] / baseline
            item['status'] = 'SPIKE' if item['oiChangePct'] >= 20 - 1e-9 and item['volumeRatio'] >= 2 else 'NO_SPIKE'
        results.append(item)
    valid = [r for r in results if r['status'] != 'MISSING']
    return dict(date=date, status='SPIKE' if any(r['status'] == 'SPIKE' for r in valid) else
                'NO_SPIKE' if valid else 'MISSING', contracts=results,
                evaluatedContracts=len(valid), missingContracts=len(results)-len(valid),
                coverage=sorted(set(str(r.get('coverage', 'UNKNOWN')) for r in candidates)),
                inferenceScope='OBSERVED_EXACT_CONTRACTS_ONLY',
                specialSession=dict(current=date in special, baselineDates=[d for d in special if d != date]),
                primaryComparable=not bool(special),
                comparability='SPECIAL_SESSION_VOLUME_COMPARABILITY' if special else 'ORDINARY_SESSION_VOLUME',
                reasons=[] if candidates else ['NO_CALL_CONTRACT_DATA'])


def outcomes(stocks, sessions, event_index, verified_calendar=False, actions=None):
    by_date = clean_series(stocks, ('date',))
    baseline = by_date.get((sessions[event_index-1],)) if event_index else None
    result = {}
    for horizon in HORIZONS:
        end = event_index + horizon  # 0 reaction session, +1 first subsequent session
        item = dict(status='MISSING', closeReturnPct=None, maxHighReturnPct=None, minLowReturnPct=None,
                    bigMove=None, direction=None, baselineDate=sessions[event_index-1] if event_index else None,
                    endDate=sessions[end] if end < len(sessions) else None)
        item.update(corporateActionStatus='UNREVIEWED', adjustedCloseReturnPct=None)
        if not baseline or not number(baseline.get('close')) or baseline['close'] <= 0 or end >= len(sessions):
            result[str(horizon)] = item
            continue
        dates = sessions[event_index:end+1]
        bars = [by_date.get((date,)) for date in dates]
        if (not verified_calendar and has_weekday_hole([sessions[event_index-1]] + dates)) or any(
                not bar or any(not number(bar.get(f)) or bar[f] <= 0 for f in ('close', 'high', 'low')) for bar in bars):
            result[str(horizon)] = item
            continue
        close_return = (bars[-1]['close'] / baseline['close'] - 1) * 100
        item.update(status='AVAILABLE', closeReturnPct=close_return,
                    maxHighReturnPct=(max(b['high'] for b in bars)/baseline['close']-1)*100,
                    minLowReturnPct=(min(b['low'] for b in bars)/baseline['close']-1)*100,
                    bigMove=abs(close_return) >= 5-1e-9,
                    direction='UP' if close_return > 0 else 'DOWN' if close_return < 0 else 'FLAT')
        crossed = [a for a in actions or [] if sessions[event_index-1] < a['effectiveDate'] <= sessions[end]]
        item['knownCorporateActions'] = crossed
        factor = math.prod(a['priceNormalizationFactor'] for a in crossed
                           if number(a.get('priceNormalizationFactor')) and a['priceNormalizationFactor'] > 0)
        item['knownPartialActionPriceFactor'] = factor
        item['knownActionPriceFactor'] = factor if all(number(a.get('priceNormalizationFactor')) and
            a['priceNormalizationFactor'] > 0 for a in crossed) else None
        # A handful of verified splits does not prove the complete factor chain.
        complete = bool(crossed) and all(a.get('chainComplete') is True and
            str(a.get('status', '')).startswith('OFFICIAL_') and number(a.get('priceNormalizationFactor'))
            and a['priceNormalizationFactor'] > 0 for a in crossed)
        if complete:
            item.update(corporateActionStatus='VERIFIED_COMPLETE_FACTOR_CHAIN',
                        adjustedCloseReturnPct=(bars[-1]['close']*factor/baseline['close']-1)*100)
        elif crossed:
            item['corporateActionStatus'] = 'KNOWN_ACTION_INCOMPLETE_CHAIN'
        result[str(horizon)] = item
    return result


def reaction_anchor(event, sessions):
    if event.get('joinEligible') is False:
        return None, 'UNVERIFIED_EVENT_SESSION', 'EXCLUDED'
    event_date = event['eventDate']
    anchor = next((i for i, d in enumerate(sessions) if d >= event_date), None)
    event_at = event.get('eventAt')
    timing_basis = 'OCCURRENCE' if event_at else 'DATE_ONLY'
    if not event_at and event.get('eventDateBasis') == 'PUBLIC_ANNOUNCEMENT_OR_ORDER' and event.get('availabilityPrecision') == 'TIMESTAMP':
        event_at = event.get('publishedAt')
        timing_basis = 'PUBLICATION_AS_ANNOUNCEMENT'
    timing = 'UNKNOWN_TIME'
    if event_at:
        try:
            stamp = dt.datetime.fromisoformat(event_at.replace('Z', '+00:00'))
            if stamp.tzinfo:
                local = stamp.astimezone(dt.timezone(dt.timedelta(hours=5, minutes=30)))
                local_date = local.date().isoformat()
                timing = 'AFTER_CLOSE' if local.time() >= dt.time(15, 30) else 'BEFORE_OR_DURING_SESSION'
                anchor = next((i for i, d in enumerate(sessions) if d > local_date), None) if timing == 'AFTER_CLOSE' else next((i for i, d in enumerate(sessions) if d >= local_date), None)
        except ValueError:
            timing = 'INVALID_TIME'
    return anchor, timing, timing_basis


def study_event(event, options, stocks, sessions, verified_calendar=False):
    # Date-only or unknown publication times never imply knowledge before the signal.
    if event.get('joinEligible') is False:
        return dict(event=event, status='EVENT_JOIN_EXCLUDED', timing='UNVERIFIED_EVENT_SESSION',
                    reason=event.get('joinExclusion', 'UNVERIFIED_EVENT_SESSION'), lags={}, outcomes={},
                    interpretation='RETROSPECTIVE_ASSOCIATION_NOT_CAUSAL',
                    calendar='VERIFIED' if verified_calendar else 'OBSERVED_ONLY')
    options = prepare_options(options)
    anchor, timing, timing_basis = reaction_anchor(event, sessions)
    result = dict(event=event, timing=timing, timingBasis=timing_basis, interpretation='RETROSPECTIVE_ASSOCIATION_NOT_CAUSAL',
                  calendar='VERIFIED' if verified_calendar else 'OBSERVED_ONLY', lagAnchor='REACTION_SESSION', lags={}, outcomes={})
    if anchor is None:
        result['status'] = 'EVENT_OUTSIDE_CALENDAR'
        return result
    result.update(status='ANALYSED', reactionSession=sessions[anchor])
    result['outcomes'] = outcomes(stocks, sessions, anchor, verified_calendar, options.get('actions'))
    for lag in LAGS:
        idx = anchor-lag
        if idx < 0:
            result['lags'][str(lag)] = dict(status='MISSING', reasons=['CALENDAR_BASELINE_SHORT'], contracts=[])
            continue
        signal = evaluate_signal(options, sessions, idx, verified_calendar)
        exact = options['exact']
        for contract in signal['contracts']:
            if contract['status'] != 'SPIKE':
                continue
            identity = (contract['expiry'], contract['strike'], 'CE')
            entry = exact.get((sessions[idx],) + identity)
            contract['optionCloseReturns'] = {}
            for horizon in HORIZONS:
                end = anchor + horizon
                end_date = sessions[end] if end < len(sessions) else None
                final = exact.get((end_date,) + identity) if end_date else None
                reason = 'MISSING_OR_NO_TRADE'
                value = None
                if end_date and end_date > contract['expiry']:
                    reason = 'BEYOND_EXPIRY'
                elif end_date and any(sessions[idx] < a['effectiveDate'] <= end_date for a in options.get('actions', [])):
                    reason = 'CORPORATE_ACTION_CONTRACT_ADJUSTMENT_UNVERIFIED'
                elif entry and final and all(number(r.get('close')) and r['close'] > 0
                                             and number(r.get('volume')) and r['volume'] > 0 for r in (entry, final)):
                    value = (final['close']/entry['close']-1)*100
                    reason = 'DESCRIPTIVE_CLOSE_NOT_EXECUTABLE_PNL'
                contract['optionCloseReturns'][str(horizon)] = dict(returnPct=value, reason=reason,
                    entryDate=sessions[idx], endDate=end_date)
        signal['eventKnownAtSignal'] = 'UNKNOWN'
        explicit_availability = 'available_at' in event
        published = event.get('available_at') if explicit_availability else event.get('publishedAt')
        if published:
            try:
                stamp = dt.datetime.fromisoformat(published.replace('Z', '+00:00'))
                cutoff = dt.datetime.fromisoformat(sessions[idx]+'T15:30:00+05:30')
                if stamp.tzinfo:
                    signal['eventKnownAtSignal'] = 'YES' if stamp <= cutoff else 'NO'
            except ValueError:
                pass
        elif not explicit_availability and event.get('publicationDate'):
            signal['eventKnownAtSignal'] = 'YES' if event['publicationDate'] < sessions[idx] else 'UNKNOWN'
        result['lags'][str(lag)] = signal
    return result


def move_census(db, sessions, events, verified_calendar=False, actions=None, special_sessions=None):
    """Every available stock-session, not only handpicked event examples."""
    queue = []
    counts = collections.Counter()
    known = collections.defaultdict(list)
    for event in events:
        anchor, timing, basis = reaction_anchor(event, sessions)
        if anchor is not None:
            known[(event['symbol'], sessions[anchor])].append(dict(id=event.get('id'), eventDate=event['eventDate'], reactionSession=sessions[anchor], timing=timing, timingBasis=basis))
    symbols = [r[0] for r in db.execute('SELECT DISTINCT symbol FROM stocks ORDER BY symbol')]
    for symbol in symbols:
        symbol_actions = [a for a in actions or [] if a['symbol'] == symbol]
        rows = [dict(r) for r in db.execute('SELECT * FROM stocks WHERE symbol=?', (symbol,))]
        indexed = clean_series(rows, ('date',))
        option_index = None
        for index, date in enumerate(sessions):
            if not '2021-10-20' <= date <= '2026-10-19':
                continue
            current = indexed.get((date,))
            if not current:
                counts['missingStockSessions'] += 1
                continue
            counts['observedStockSessions'] += 1
            previous = indexed.get((sessions[index-1],)) if index else None
            if not previous or any(not number(r.get('close')) or r['close'] <= 0 for r in (current, previous)):
                counts['missingPreviousClose'] += 1
                continue
            if not verified_calendar and has_weekday_hole(sessions[index-1:index+1]):
                counts['unverifiedCalendarGap'] += 1
                continue
            counts['comparableStockSessions'] += 1
            change = (current['close']/previous['close']-1)*100
            provider_prev = current.get('prev_close')
            mismatch = (number(provider_prev) and provider_prev > 0 and
                        abs(provider_prev/previous['close']-1) > 0.001)
            if abs(change) < 5-1e-9:
                continue
            if option_index is None:
                option_index = prepare_options([dict(r) for r in db.execute(
                    "SELECT * FROM options WHERE symbol=? AND option_type='CE'", (symbol,))], symbol_actions, special_sessions)
            lag_signals = {}
            for lag in LAGS:
                if index-lag < 0:
                    lag_signals[str(lag)] = dict(status='MISSING', reasons=['CALENDAR_BASELINE_SHORT'])
                    continue
                signal = evaluate_signal(option_index, sessions, index-lag, verified_calendar)
                signal['missingReasonCounts'] = dict(collections.Counter(
                    reason for contract in signal['contracts'] for reason in contract['reasons']))
                signal['contracts'] = [contract for contract in signal['contracts'] if contract['status'] == 'SPIKE']
                lag_signals[str(lag)] = signal
            queue.append(dict(symbol=symbol, date=date, rawCloseReturnPct=change,
                direction='UP' if change > 0 else 'DOWN', status='RAW_MOVE_REVIEW_REQUIRED',
                previousClose=previous['close'], currentClose=current['close'],
                providerPreviousClose=provider_prev, previousCloseMismatch=bool(mismatch),
                corporateActionStatus='KNOWN_ACTION_REVIEW_REQUIRED' if any(a['effectiveDate'] == date for a in symbol_actions) else 'UNREVIEWED',
                knownCorporateActions=[a for a in symbol_actions if a['effectiveDate'] == date], historicalEligibility='UNVERIFIED',
                eventIds=[e['id'] for e in known[(symbol, date)]], eventLinks=known[(symbol, date)], newsStatus='LEDGER_LINKED' if known[(symbol, date)] else 'UNKNOWN',
                source_id=current.get('source_id'), lags=lag_signals,
                outcomes=outcomes(rows, sessions, index, verified_calendar, symbol_actions)))
    return dict(selection='MOVE_FIRST_OUTCOME_CONDITIONED_NOT_PREDICTIVE_VALIDATION',
                countUnit='DISTINCT_SYMBOLS_NOT_UNIQUE_COMPANIES',
                denominators=dict(counts), count=len(queue),
                stocks=len(set(row['symbol'] for row in queue)), rows=queue)


def control_for(event, all_events, sessions, eligible_dates=None):
    """Prior same-stock/weekday anchor, >=30 sessions away; exclude ±5 known events."""
    if event.get('joinEligible') is False:
        return None
    idx, _, _ = reaction_anchor(event, sessions)
    if idx is None:
        return None
    occupied = [anchor for e in all_events if e['symbol'] == event['symbol']
                for anchor, _, _ in [reaction_anchor(e, sessions)] if anchor is not None]
    weekday = dt.date.fromisoformat(sessions[idx]).weekday()
    for candidate in range(idx-30, 24, -1):
        if eligible_dates is not None and sessions[candidate] not in eligible_dates:
            continue
        if not ANALYSIS_START <= sessions[candidate] <= ANALYSIS_END:
            continue
        if dt.date.fromisoformat(sessions[candidate]).weekday() == weekday and all(abs(candidate-i) > 5 for i in occupied):
            return dict(id='CONTROL:'+str(event.get('id')), symbol=event['symbol'], eventDate=sessions[candidate],
                        category='MATCHED_NON_EVENT_CONTROL', matchedEventId=event.get('id'),
                        controlLimit='No known ledger event ±5 sessions; incomplete ledger cannot prove no event')
    return None


def compact_evidence(result):
    for signal in result.get('lags', {}).values():
        contracts = signal.get('contracts', [])
        signal['missingReasonCounts'] = dict(collections.Counter(
            reason for contract in contracts for reason in contract.get('reasons', [])))
        signal['contractDetailScope'] = 'SPIKES_ONLY; ALL_OBSERVED_COUNTS_RETAINED'
        signal['contracts'] = [c for c in contracts if c['status'] == 'SPIKE']
    return result


def rejoin_census_events(census, events, sessions):
    links = collections.defaultdict(list)
    for event in canonical_events(events):
        anchor, timing, basis = reaction_anchor(event, sessions)
        if anchor is not None:
            links[(event['symbol'], sessions[anchor])].append(dict(id=event.get('id'),
                eventDate=event['eventDate'], reactionSession=sessions[anchor], timing=timing, timingBasis=basis))
    for row in census['rows']:
        matched = links[(row['symbol'], row['date'])]
        row.update(eventIds=[e['id'] for e in matched], eventLinks=matched,
                   newsStatus='LEDGER_LINKED' if matched else 'UNKNOWN')
    return census


def run(db_path, events, calendar=None, actions=None, special_sessions=None, reuse_census=None, compact=False):
    db = sqlite3.connect('file:'+pathlib.Path(db_path).resolve().as_posix()+'?mode=ro', uri=True)
    db.row_factory = sqlite3.Row
    sessions = sorted(set(calendar or [r[0] for r in db.execute('SELECT date FROM sessions ORDER BY date')]))
    events = [e for e in canonical_events(events) if ANALYSIS_START <= e['eventDate'] <= ANALYSIS_END]
    rows, controls, scope_exclusions, control_missing = [], [], [], []
    for symbol in sorted(set(e['symbol'] for e in events)):
        options = prepare_options([dict(r) for r in db.execute("SELECT * FROM options WHERE symbol=? AND option_type='CE'", (symbol,))],
                                  [a for a in actions or [] if a['symbol'] == symbol], special_sessions)
        stocks = [dict(r) for r in db.execute('SELECT * FROM stocks WHERE symbol=?', (symbol,))]
        # Regular stocks are daily FUTSTK/STF-filtered cash; special cash uses dated OPTSTK symbols.
        # Use either side so a missing cash bar does not erase exact option evidence.
        option_dates = {r[0] for r in db.execute('SELECT DISTINCT date FROM options WHERE symbol=?', (symbol,))}
        stock_dates = {r['date'] for r in stocks}
        eligible_dates = option_dates | stock_dates
        for event in (e for e in events if e['symbol'] == symbol):
            anchor, timing, basis = reaction_anchor(event, sessions)
            reaction_date = sessions[anchor] if anchor is not None else None
            if reaction_date not in eligible_dates:
                scope_exclusions.append(dict(event=event, reactionSession=reaction_date,
                    reason=('UNKNOWN_OR_EXCLUDED_REACTION_SESSION' if anchor is None else
                            'NO_DATED_FO_MEMBERSHIP_EVIDENCE'),
                    joinExclusion=event.get('joinExclusion'), historicalSymbolObserved=bool(eligible_dates),
                    timing=timing, timingBasis=basis))
                continue
            membership = dict(status='DATED_FO_MEMBERSHIP_EVIDENCED', date=reaction_date,
                optionRecord=reaction_date in option_dates,
                historicalFoFilteredStockRecord=reaction_date in stock_dates)
            result = study_event(event, options, stocks, sessions, calendar is not None)
            result['historicalEligibility'] = membership
            rows.append(compact_evidence(result) if compact else result)
            control = control_for(event, events, sessions, eligible_dates)
            if control:
                result = study_event(control, options, stocks, sessions, calendar is not None)
                result['historicalEligibility'] = dict(status='DATED_FO_MEMBERSHIP_EVIDENCED',
                    date=control['eventDate'], optionRecord=control['eventDate'] in option_dates,
                    historicalFoFilteredStockRecord=control['eventDate'] in stock_dates)
                controls.append(compact_evidence(result) if compact else result)
            else:
                control_missing.append(dict(eventId=event.get('id'), symbol=symbol,
                    reason='NO_MATCHED_DATED_FO_CONTROL_WITHIN_PROTOCOL'))
    census = reuse_census if reuse_census is not None else move_census(db, sessions, events, calendar is not None, actions, special_sessions)
    db.close()
    def summarize(items):
        result = {}
        for lag in LAGS:
            observed = [r.get('lags', {}).get(str(lag), {'status':'MISSING'}) for r in items]
            counts = dict(collections.Counter(r['status'] if r.get('primaryComparable', True) else
                                              'EXCLUDED_SPECIAL_SESSION' for r in observed))
            counts['aggregateBasis'] = 'PRIMARY_COMPARABLE_SESSION; SPECIAL_SESSION_SEPARATE'
            sensitivity = [r for r in observed if not r.get('primaryComparable', True)]
            counts['specialSessionSensitivity'] = dict(count=len(sensitivity),
                rawStatusCounts=dict(collections.Counter(r['status'] for r in sensitivity)))
            counts['denominatorEvents'] = len(items)
            counts['stocksWithSpike'] = sorted(set(r['event']['symbol'] for r in items if r.get('lags', {}).get(str(lag), {}).get('status') == 'SPIKE'
                                                  and r.get('lags', {}).get(str(lag), {}).get('primaryComparable', True)))
            counts['outcomesBySignal'] = {}
            for signal_status in ('SPIKE', 'NO_SPIKE', 'MISSING'):
                selected = [r for r in items if r.get('lags', {}).get(str(lag), {}).get('status', 'MISSING') == signal_status
                            and r.get('lags', {}).get(str(lag), {}).get('primaryComparable', True)]
                horizon_stats = {}
                for horizon in HORIZONS:
                    observed_outcomes = [r.get('outcomes', {}).get(str(horizon), {}) for r in selected]
                    available = [o for o in observed_outcomes if o.get('status') == 'AVAILABLE']
                    comparable = [dict(o, measuredReturn=o['adjustedCloseReturnPct'] if
                        o.get('adjustedCloseReturnPct') is not None else o['closeReturnPct'])
                        for o in available if o.get('corporateActionStatus') != 'KNOWN_ACTION_INCOMPLETE_CHAIN']
                    big = [o for o in comparable if abs(o['measuredReturn']) >= 5-1e-9]
                    horizon_stats[str(horizon)] = dict(events=len(selected), measured=len(comparable),
                        missing=len(selected)-len(available),
                        excludedKnownAction=len(available)-len(comparable),
                        rawMeasured=len(available), rawBigMove=sum(o['bigMove'] for o in available),
                        bigMove=len(big), upBigMove=sum(o['measuredReturn'] > 0 for o in big),
                        downBigMove=sum(o['measuredReturn'] < 0 for o in big),
                        bigMoveFraction=len(big)/len(comparable) if comparable else None,
                        actionRisk='UNKNOWN_ACTIONS_STILL_UNREVIEWED; KNOWN_INCOMPLETE_CHAINS_EXCLUDED')
                counts['outcomesBySignal'][signal_status] = horizon_stats
            result[str(lag)] = counts
        return result
    cohort_summaries = {}
    for name, start, end in (('discovery', '2021-10-20', '2024-10-19'),
                             ('heldout', '2024-10-20', '2026-10-19')):
        cohort_rows = [r for r in rows if start <= r['event']['eventDate'] <= end]
        ids = set(r['event'].get('id') for r in cohort_rows)
        cohort_controls = [r for r in controls if r['event'].get('matchedEventId') in ids]
        cohort_moves = [r for r in census['rows'] if start <= r['date'] <= end]
        cohort_summaries[name] = dict(start=start, end=end, assignment='ORIGINAL_EVENT_DATE; CONTROL_FOLLOWS_MATCHED_EVENT',
            eventSummary=summarize(cohort_rows), controlSummary=summarize(cohort_controls),
            rawMoveCount=len(cohort_moves), rawMoveStocks=len(set(r['symbol'] for r in cohort_moves)),
            thresholdFitted=False)
    return dict(protocol='stock-event-v1', scope='2021-10-20..2026-10-19', events=rows, controls=controls,
                scopeEligibility=dict(basis='REACTION_SESSION_DATED_OPTSTK_OR_DAILY_FUTSTK_STF_FILTERED_CASH_RECORD',
                    inputEventGroups=len(events), includedEventGroups=len(rows), excludedEventGroups=len(scope_exclusions),
                    exclusionCounts=dict(collections.Counter(e['reason'] for e in scope_exclusions)),
                    absenceMeaning='NO_EVIDENCE_NOT_PROOF_OF_INELIGIBILITY; NO_CURRENT_UNIVERSE_FILTER'),
                scopeExclusions=scope_exclusions, unmatchedControls=control_missing,
                inputSessionRange=dict(start=sessions[0] if sessions else None, end=sessions[-1] if sessions else None),
                analysisRange=dict(start=ANALYSIS_START, end=ANALYSIS_END,
                    warmupUse='PRE_SCOPE_SESSIONS_ONLY_FOR_BASELINES; EXCLUDED_FROM_EVENTS_CONTROLS_AND_MOVE_CENSUS'),
                countUnit='DISTINCT_SYMBOLS_NOT_UNIQUE_COMPANIES; NO_AUTOMATIC_RENAME_STITCHING',
                summary=summarize(rows), controlSummary=summarize(controls), moveCensus=census,
                cohorts=cohort_summaries,
                optionData=dict(frequency='DAILY_EOD', iv='UNAVAILABLE', bidAsk='UNAVAILABLE',
                                intradayTimestamps='UNAVAILABLE', executablePnl='NOT_MEASURED'),
                corporateActions=dict(ledger=actions or [], completeness='INCOMPLETE_REVIEWED_SEED',
                    unknownActionRisk='Unlisted corporate actions can still contaminate prices, OI and contract units'),
                limitations=['Retrospective association, not causation or predictive validation',
                             'CALL OI and volume cannot identify buying versus writing or insider activity',
                             'Current/available symbol coverage is not complete historical F&O membership',
                             'Unadjusted stock returns require corporate-action review',
                             'Event ledger source completeness is not assumed',
                             'OI shares and volume contracts are compared within their own units only'])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--db', required=True)
    parser.add_argument('--events', required=True)
    parser.add_argument('--calendar', help='Verified JSON array of all exchange trading dates')
    parser.add_argument('--out', required=True)
    parser.add_argument('--corporate-actions', help='Reviewed JSONL action evidence; incomplete ledger remains explicit')
    parser.add_argument('--reuse-census', help='Existing study JSON; reuse its move-first census without rescanning')
    parser.add_argument('--compact-contracts', action='store_true', help='Keep spike details and all counts/reasons')
    parser.add_argument('--exploratory', action='store_true', help='Mark unreviewed event candidate output')
    args = parser.parse_args()
    events = canonical_events([json.loads(line) for line in pathlib.Path(args.events).read_text(encoding='utf-8-sig').splitlines() if line.strip()])
    events = [e for e in events if '2021-10-20' <= e.get('eventDate', '') <= '2026-10-19']
    if args.exploratory:
        for event in events:
            event['eventGroupId'] = '{}:{}:{}'.format(event['symbol'], event['eventDate'], event.get('category'))
            event['exploratoryGrouping'] = 'CONSERVATIVE_SYMBOL_DATE_CATEGORY; DISTINCT_SAME_DAY_EVENTS_MAY_COLLAPSE'
    calendar = json.loads(pathlib.Path(args.calendar).read_text(encoding='utf-8-sig')) if args.calendar else None
    calendar_evidence = None
    if isinstance(calendar, dict):
        calendar_evidence = calendar
        if calendar.get('unresolved_gaps') != [] or 'verified_closed_dates' not in calendar:
            raise ValueError('Calendar evidence incomplete; omit --calendar for explicit OBSERVED_ONLY run')
        calendar = calendar['session_dates']
    actions = [json.loads(line) for line in pathlib.Path(args.corporate_actions).read_text(encoding='utf-8-sig').splitlines()
               if line.strip()] if args.corporate_actions else None
    special_sessions = calendar_evidence.get('observed_holiday_sessions', []) if calendar_evidence else []
    if special_sessions and isinstance(special_sessions[0], dict):
        special_sessions = [r['date'] for r in special_sessions]
    reused = json.loads(pathlib.Path(args.reuse_census).read_text(encoding='utf-8'))['moveCensus'] if args.reuse_census else None
    if reused is not None and not args.exploratory:
        if calendar is None:
            raise ValueError('Reviewed census rejoin requires explicit session calendar')
        reused = rejoin_census_events(reused, events, calendar)
    report = run(args.db, events, calendar, actions, special_sessions, reused, args.compact_contracts)
    report['calendarEvidence'] = calendar_evidence
    report['studyClass'] = 'EXPLORATORY_UNREVIEWED_EVENT_CANDIDATES' if args.exploratory else 'REVIEWED_EVENT_LEDGER'
    report['reusedCensusPath'] = args.reuse_census
    if args.reuse_census:
        report['reusedCensusEventLinks'] = ('FROM_ORIGINAL_CENSUS_LEDGER; NOT_REJOINED_TO_EXPLORATORY_CANDIDATES'
            if args.exploratory else 'REJOINED_TO_REVIEWED_SNAPSHOT_REACTION_SESSIONS')
    path = pathlib.Path(args.out)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')
    temporary.replace(path)
    print(json.dumps(dict(events=len(report['events']), controls=len(report['controls']), summary=report['summary'])))


if __name__ == '__main__':
    main()
