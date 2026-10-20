import importlib.util
import pathlib
import unittest
import datetime as dt
import sqlite3
import tempfile

spec = importlib.util.spec_from_file_location('study', pathlib.Path(__file__).resolve().parents[1] / 'tools/stock-event-study.py')
study = importlib.util.module_from_spec(spec)
spec.loader.exec_module(study)


def fixture():
    start = dt.date(2025, 1, 1)
    sessions = [(start+dt.timedelta(days=i)).isoformat() for i in range(100) if (start+dt.timedelta(days=i)).weekday()<5]
    options = [dict(date=d, symbol='AAA', expiry='2025-04-30', strike=100., option_type='CE', oi=100, volume=10, close=5., coverage='FULL_RAW_FO') for d in sessions]
    stocks = [dict(date=d, symbol='AAA', close=100., high=101., low=99.) for d in sessions]
    event = dict(id='E',symbol='AAA',eventDate=sessions[40],category='RESULTS',publicationDate=sessions[40])
    options[38].update(oi=120,volume=20)
    return sessions,options,stocks,event


class StudyTest(unittest.TestCase):
    def test_thresholds_and_future_poison(self):
        sessions,options,stocks,event=fixture()
        a=study.study_event(event,options,stocks,sessions,True)
        self.assertEqual(a['lags']['2']['status'],'SPIKE')
        self.assertEqual(a['lags']['3']['status'],'NO_SPIKE')
        self.assertEqual(a['lags']['2']['contracts'][0]['baselineCount'],20)
        for r in options[39:]: r.update(oi=999999,volume=999999)
        b=study.study_event(event,options,stocks,sessions,True)
        self.assertEqual(a['lags']['2']['contracts'][0]['volumeRatio'],b['lags']['2']['contracts'][0]['volumeRatio'])

    def test_gap_not_silently_previous_observation(self):
        sessions,options,stocks,event=fixture()
        options.pop(37)
        a=study.study_event(event,options,stocks,sessions,True)
        self.assertEqual(a['lags']['2']['status'],'MISSING')

    def test_zero_oi(self):
        sessions,options,stocks,event=fixture()
        options[37]['oi']=0
        a=study.study_event(event,options,stocks,sessions,True)
        self.assertIn('ZERO_OR_MISSING_PREVIOUS_OI',a['lags']['2']['contracts'][0]['reasons'])

    def test_rollover_strike_and_expiry(self):
        for field,value in [('strike',110.),('expiry','2025-05-30')]:
            sessions,options,stocks,event=fixture()
            options[38][field]=value
            self.assertEqual(study.study_event(event,options,stocks,sessions,True)['lags']['2']['status'],'MISSING')

    def test_minimum_baseline(self):
        sessions,options,stocks,event=fixture()
        options=[r for i,r in enumerate(options) if i not in range(18,30)]
        self.assertEqual(study.study_event(event,options,stocks,sessions,True)['lags']['2']['status'],'MISSING')

    def test_conflicting_duplicate_is_missing(self):
        sessions,options,stocks,event=fixture()
        options.append(dict(options[38],oi=130))
        a=study.study_event(event,options,stocks,sessions,True)
        self.assertEqual(a['lags']['2']['status'],'MISSING')
        self.assertEqual(len(a['lags']['2']['contracts']),1)

    def test_duplicate_events(self):
        _,_,_,event=fixture()
        events=study.canonical_events([dict(event,sourceUrl='a'),dict(event,id='E2',sourceUrl='b')])
        self.assertEqual(len(events),1)
        self.assertEqual(events[0]['sourceUrls'],['a','b'])
        self.assertEqual(events[0]['duplicateRecords'],1)

    def test_after_close_and_unknown_time(self):
        sessions,options,stocks,event=fixture()
        a=study.study_event(event,options,stocks,sessions,True)
        self.assertEqual(a['timing'],'UNKNOWN_TIME')
        event['eventAt']=event['eventDate']+'T16:00:00+05:30'
        b=study.study_event(event,options,stocks,sessions,True)
        self.assertEqual(b['reactionSession'],sessions[41])

    def test_returns_downside_and_missing_bars(self):
        sessions,options,stocks,event=fixture()
        stocks[40].update(close=94,high=101,low=93)
        a=study.study_event(event,options,stocks,sessions,True)
        self.assertTrue(a['outcomes']['0']['bigMove'])
        self.assertEqual(a['outcomes']['0']['direction'],'DOWN')
        self.assertEqual(a['outcomes']['1']['endDate'],sessions[41])
        stocks.pop(41)
        a=study.study_event(event,options,stocks,sessions,True)
        self.assertEqual(a['outcomes']['3']['status'],'MISSING')

    def test_option_returns_and_expiry(self):
        sessions,options,stocks,event=fixture()
        options[40]['close']=10
        a=study.study_event(event,options,stocks,sessions,True)
        self.assertEqual(a['lags']['2']['contracts'][0]['optionCloseReturns']['0']['returnPct'],100)
        for r in options: r['expiry']=sessions[39]
        a=study.study_event(event,options,stocks,sessions,True)
        self.assertEqual(a['lags']['2']['contracts'][0]['optionCloseReturns']['1']['reason'],'BEYOND_EXPIRY')

    def test_date_only_availability_not_same_day_known(self):
        sessions,options,stocks,event=fixture()
        event['publicationDate']=sessions[38]
        self.assertEqual(study.study_event(event,options,stocks,sessions,True)['lags']['2']['eventKnownAtSignal'],'UNKNOWN')
        event['publishedAt']=sessions[38]+'T10:00:00+05:30'
        self.assertEqual(study.study_event(event,options,stocks,sessions,True)['lags']['2']['eventKnownAtSignal'],'YES')
        event['available_at'] = None
        self.assertEqual(study.study_event(event,options,stocks,sessions,True)['lags']['2']['eventKnownAtSignal'],'UNKNOWN')
        event['available_at'] = sessions[45]+'T10:00:00+05:30'
        self.assertEqual(study.study_event(event,options,stocks,sessions,True)['lags']['2']['eventKnownAtSignal'],'NO')

    def test_observed_calendar_hole(self):
        sessions,options,stocks,event=fixture()
        sessions.pop(30)
        a=study.study_event(event,options,stocks,sessions,False)
        self.assertEqual(a['lags']['2']['status'],'MISSING')
        self.assertIn('UNVERIFIED_CALENDAR_GAP',a['lags']['2']['contracts'][0]['reasons'])

    def test_controls(self):
        sessions,options,stocks,event=fixture()
        event['eventDate']=sessions[65]
        c=study.control_for(event,[event],sessions)
        self.assertIsNotNone(c)
        self.assertLessEqual(sessions.index(c['eventDate']),35)
        self.assertEqual(dt.date.fromisoformat(c['eventDate']).weekday(),dt.date.fromisoformat(event['eventDate']).weekday())
        conflict = dict(id='OTHER', symbol='AAA', eventDate=sessions[29],
                        eventAt=sessions[29]+'T17:00:00+05:30')
        guarded = study.control_for(event, [event, conflict], sessions)
        self.assertTrue(guarded is None or abs(sessions.index(guarded['eventDate'])-30) > 5)

    def test_warmup_sessions_do_not_become_in_scope_controls(self):
        start = dt.date(2021, 9, 1)
        sessions = [(start+dt.timedelta(days=i)).isoformat() for i in range(120)
                    if (start+dt.timedelta(days=i)).weekday() < 5]
        event = dict(id='E', symbol='AAA', eventDate='2021-10-25')
        self.assertIsNone(study.control_for(event, [event], sessions))
        event['eventDate'] = '2021-12-20'
        control = study.control_for(event, [event], sessions)
        self.assertIsNotNone(control)
        self.assertGreaterEqual(control['eventDate'], study.ANALYSIS_START)

    def test_sqlite_end_to_end_census_and_denominators(self):
        sessions, options, stocks, event = fixture()
        stocks[40].update(close=106, high=107, low=99)
        with tempfile.TemporaryDirectory() as folder:
            db_path = pathlib.Path(folder) / 'data.sqlite'
            db = sqlite3.connect(db_path)
            db.execute('CREATE TABLE sessions(date TEXT)')
            db.executemany('INSERT INTO sessions VALUES (?)', [(d,) for d in sessions])
            db.execute('CREATE TABLE stocks(date TEXT,symbol TEXT,close REAL,high REAL,low REAL)')
            db.executemany('INSERT INTO stocks VALUES (:date,:symbol,:close,:high,:low)', stocks)
            db.execute('CREATE TABLE options(date TEXT,symbol TEXT,expiry TEXT,strike REAL,option_type TEXT,oi REAL,volume REAL,close REAL,coverage TEXT)')
            db.executemany('INSERT INTO options VALUES (:date,:symbol,:expiry,:strike,:option_type,:oi,:volume,:close,:coverage)', options)
            db.commit()
            db.close()
            report = study.run(db_path, [event, dict(event,id='M',symbol='MISSING')], sessions)
            self.assertEqual(report['summary']['2']['denominatorEvents'], 1)
            self.assertEqual(report['summary']['2']['SPIKE'], 1)
            self.assertEqual(report['scopeEligibility']['excludedEventGroups'], 1)
            self.assertEqual(report['scopeExclusions'][0]['reason'], 'NO_DATED_FO_MEMBERSHIP_EVIDENCE')
            self.assertEqual(report['summary']['2']['outcomesBySignal']['SPIKE']['0']['upBigMove'], 1)
            self.assertEqual(report['moveCensus']['count'], 2)
            self.assertEqual(report['moveCensus']['rows'][0]['newsStatus'], 'LEDGER_LINKED')
            self.assertEqual(report['moveCensus']['rows'][1]['newsStatus'], 'UNKNOWN')
            self.assertEqual(report['moveCensus']['rows'][0]['status'], 'RAW_MOVE_REVIEW_REQUIRED')
            self.assertEqual(report['moveCensus']['rows'][0]['lags']['2']['status'], 'SPIKE')
            self.assertEqual(len(report['moveCensus']['rows'][0]['lags']['2']['contracts']), 1)
            self.assertIn('OUTCOME_CONDITIONED', report['moveCensus']['selection'])
            self.assertEqual(report['cohorts']['heldout']['eventSummary']['2']['denominatorEvents'], 1)
            self.assertEqual(report['cohorts']['discovery']['eventSummary']['2']['denominatorEvents'], 0)
            event.update(eventDate=sessions[39], eventAt=sessions[39]+'T17:00:00+05:30')
            shifted = study.run(db_path, [event], sessions)
            link = shifted['moveCensus']['rows'][0]['eventLinks'][0]
            self.assertEqual(link['eventDate'], sessions[39])
            self.assertEqual(link['reactionSession'], sessions[40])
            self.assertEqual(link['timing'], 'AFTER_CLOSE')
            self.assertEqual(shifted['events'][0]['lagAnchor'], 'REACTION_SESSION')
            self.assertEqual(shifted['events'][0]['lags']['2']['date'], sessions[38])
            special = study.run(db_path, [event], sessions, special_sessions=[sessions[35]])
            self.assertEqual(special['events'][0]['lags']['2']['status'], 'SPIKE')
            self.assertFalse(special['events'][0]['lags']['2']['primaryComparable'])
            self.assertEqual(special['summary']['2']['EXCLUDED_SPECIAL_SESSION'], 1)
            self.assertEqual(special['summary']['2']['specialSessionSensitivity']['rawStatusCounts']['SPIKE'], 1)
            self.assertEqual(special['summary']['2']['stocksWithSpike'], [])
            late_event = dict(event, eventDate=sessions[65], eventAt=None)
            action = dict(symbol='AAA', effectiveDate=sessions[32], priceNormalizationFactor=10,
                          status='OFFICIAL_EFFECTIVE_DATE_CONFIRMED')
            guarded_controls = study.run(db_path, [late_event], sessions, actions=[action],
                                         special_sessions=[sessions[32]])
            control_signal = guarded_controls['controls'][0]['lags']['2']
            self.assertFalse(control_signal['primaryComparable'])
            self.assertIn('CORPORATE_ACTION_BASELINE_DISCONTINUITY',
                          control_signal['contracts'][0]['reasons'])
            compact = study.run(db_path, [event], sessions, reuse_census=report['moveCensus'], compact=True)
            self.assertIs(compact['moveCensus'], report['moveCensus'])
            self.assertEqual(compact['events'][0]['lags']['3']['contracts'], [])
            self.assertEqual(compact['events'][0]['lags']['3']['evaluatedContracts'], 1)
            self.assertIn('SPIKES_ONLY', compact['events'][0]['lags']['3']['contractDetailScope'])
            action['effectiveDate'] = sessions[40]
            excluded = study.run(db_path, [event], sessions, actions=[action], reuse_census=report['moveCensus'])
            stats = excluded['summary']['2']['outcomesBySignal']['SPIKE']['0']
            self.assertEqual(stats['excludedKnownAction'], 1)
            self.assertEqual(stats['rawBigMove'], 1)
            self.assertEqual(stats['bigMove'], 0)
            moved = dict(event, eventDate=sessions[40], eventAt=sessions[40]+'T18:00:00+05:30')
            joined = study.rejoin_census_events(report['moveCensus'], [moved], sessions)
            self.assertEqual(joined['rows'][0]['eventIds'], [])
            self.assertEqual(joined['rows'][1]['eventIds'], ['E'])

    def test_dated_membership_excludes_old_symbol_and_accepts_pe_only_evidence(self):
        sessions, options, stocks, event = fixture()
        with tempfile.TemporaryDirectory() as folder:
            path = pathlib.Path(folder) / 'data.sqlite'
            db = sqlite3.connect(path)
            db.execute('CREATE TABLE sessions(date TEXT)')
            db.executemany('INSERT INTO sessions VALUES (?)', [(d,) for d in sessions])
            db.execute('CREATE TABLE stocks(date TEXT,symbol TEXT,close REAL,high REAL,low REAL)')
            db.execute('CREATE TABLE options(date TEXT,symbol TEXT,expiry TEXT,strike REAL,option_type TEXT,oi REAL,volume REAL,close REAL,coverage TEXT)')
            # OLD was in derivatives previously, but there is no dated evidence at the event.
            db.execute('INSERT INTO stocks VALUES (?,?,?,?,?)', (sessions[0], 'OLD',100,101,99))
            pe = dict(options[40], symbol='PEONLY', option_type='PE')
            db.execute('INSERT INTO options VALUES (:date,:symbol,:expiry,:strike,:option_type,:oi,:volume,:close,:coverage)', pe)
            db.commit(); db.close()
            events = [dict(event,id='OLD',symbol='OLD'), dict(event,id='PE',symbol='PEONLY'),
                      dict(event,id='EXCLUDED',symbol='PEONLY',eventGroupId='EXCLUDED',joinEligible=False)]
            report = study.run(path, events, sessions, reuse_census={'rows':[]})
            self.assertEqual(len(report['events']), 1)
            self.assertEqual(report['events'][0]['event']['id'], 'PE')
            self.assertTrue(report['events'][0]['historicalEligibility']['optionRecord'])
            self.assertEqual(report['summary']['2']['denominatorEvents'], 1)
            self.assertEqual(report['scopeEligibility']['excludedEventGroups'], 2)
            self.assertTrue(next(x for x in report['scopeExclusions'] if x['event']['id']=='OLD')['historicalSymbolObserved'])
            self.assertEqual(report['controls'], [])
            self.assertEqual(len(report['unmatchedControls']), 1)

    def test_control_requires_dated_membership_and_unknown_action_factor(self):
        sessions, options, stocks, event = fixture()
        event = dict(event,eventDate=sessions[65],eventAt=None)
        self.assertIsNone(study.control_for(event,[event],sessions,{sessions[65]}))
        action = dict(symbol='AAA',effectiveDate=sessions[40],priceNormalizationFactor=None,
                      status='OFFICIAL_DEMERGER_NO_NORMALIZATION_FACTOR')
        result = study.outcomes(stocks,sessions,40,True,[action])
        self.assertIsNone(result['0']['knownActionPriceFactor'])
        self.assertIsNone(result['0']['adjustedCloseReturnPct'])

    def test_signal_baseline_audit_survives_compaction(self):
        sessions, options, stocks, event = fixture()
        signal = study.evaluate_signal(options,sessions,38,True)
        contract = signal['contracts'][0]
        self.assertEqual(contract['previousOiDate'], sessions[37])
        self.assertEqual(contract['previousOi'], 100)
        self.assertEqual(contract['currentOi'], 120)
        self.assertEqual(contract['currentVolume'], 20)
        self.assertEqual(contract['volumeBaselineDates'], sessions[18:38])
        self.assertEqual(len(contract['volumeBaselineObservations']),20)
        self.assertTrue(all(x['date'] < sessions[38] for x in contract['volumeBaselineObservations']))
        result = study.compact_evidence({'lags':{'2':signal}})
        self.assertEqual(result['lags']['2']['contracts'][0]['volumeBaselineDates'],sessions[18:38])

    def test_snake_case_ledger(self):
        event = dict(event_id='A', symbol='AAA', event_date='2025-01-01', category='COURT',
                     source_urls=['https://example.test/evidence'])
        result = study.canonical_events([event])[0]
        self.assertEqual(result['id'], 'A')
        self.assertEqual(result['eventDate'], '2025-01-01')
        self.assertEqual(len(result['sourceUrls']), 1)

    def test_excluded_uncertain_event_session_remains_missing(self):
        sessions, options, stocks, event = fixture()
        event.update(joinEligible=False, joinExclusion='FOREIGN_TIMEZONE_UNKNOWN')
        result = study.study_event(event, options, stocks, sessions, True)
        self.assertEqual(result['status'], 'EVENT_JOIN_EXCLUDED')
        self.assertEqual(result['lags'], {})
        self.assertIsNone(study.control_for(event, [event], sessions))

    def test_precise_public_announcement_uses_publication_not_invented_occurrence(self):
        sessions, options, stocks, event = fixture()
        event.update(eventDateBasis='PUBLIC_ANNOUNCEMENT_OR_ORDER', availabilityPrecision='TIMESTAMP',
                     publishedAt=event['eventDate']+'T17:22:00+05:30')
        result = study.study_event(event, options, stocks, sessions, True)
        self.assertEqual(result['reactionSession'], sessions[41])
        self.assertEqual(result['timingBasis'], 'PUBLICATION_AS_ANNOUNCEMENT')
        self.assertNotIn('eventAt', result['event'])

    def test_action_discontinuity_and_incomplete_chain(self):
        sessions, options, stocks, event = fixture()
        action = dict(symbol='AAA', effectiveDate=sessions[30], priceNormalizationFactor=10,
                      status='OFFICIAL_EFFECTIVE_DATE_CONFIRMED')
        prepared = study.prepare_options(options, [action])
        result = study.study_event(event, prepared, stocks, sessions, True)
        self.assertIn('CORPORATE_ACTION_BASELINE_DISCONTINUITY',
                      result['lags']['2']['contracts'][0]['reasons'])
        action['effectiveDate'] = sessions[40]
        stocks[40].update(close=10, high=10.1, low=9.9)
        result = study.study_event(event, prepared, stocks, sessions, True)
        self.assertEqual(result['lags']['2']['status'], 'SPIKE')
        self.assertIsNone(result['lags']['2']['contracts'][0]['optionCloseReturns']['0']['returnPct'])
        self.assertEqual(result['outcomes']['0']['corporateActionStatus'], 'KNOWN_ACTION_INCOMPLETE_CHAIN')
        self.assertIsNone(result['outcomes']['0']['adjustedCloseReturnPct'])
        self.assertEqual(result['outcomes']['0']['closeReturnPct'], -90)
        action['chainComplete'] = True
        result = study.study_event(event, prepared, stocks, sessions, True)
        self.assertEqual(result['outcomes']['0']['adjustedCloseReturnPct'], 0)

if __name__=='__main__': unittest.main()
