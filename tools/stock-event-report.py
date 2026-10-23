"""Render offline study outputs; never upgrade partial coverage to a final result."""
import argparse
import csv
import json
from pathlib import Path


def cell(value):
    return str(value if value is not None else 'ડેટા મળ્યો નથી').replace('|', '/').replace('\n', ' ')


def percent(value):
    return f'{value:+.2f}%' if isinstance(value, (int, float)) else 'ડેટા મળ્યો નથી'


def render(report, destination, calendar_audit=None):
    destination.mkdir(parents=True, exist_ok=True)
    calendar_audit = calendar_audit or report.get('calendarAudit') or report.get('calendarEvidence') or {}
    calendar_status = calendar_audit.get('status', 'NOT_INDEPENDENTLY_CERTIFIED')
    if 'INCOMPLETE' in calendar_status or calendar_status == 'INVALID_COMPLETENESS':
        calendar_status = 'KNOWN_INCOMPLETE'
    events = report.get('events', [])
    census = report.get('moveCensus', {})
    lines = [
        '# Stock event અભ્યાસ — પ્રાથમિક પરિણામ',
        '',
        '**આ સંપૂર્ણ પાંચ વર્ષનો અંતિમ અહેવાલ નથી.** સમાચારનું coverage અને corporate actions ચકાસવાના બાકી હોઈ શકે છે.',
        '',
        '| Prediction score 1–10 | દિશા | નિર્ણય |',
        '|---|---|---|',
        '| માપ્યો નથી | ± | WAIT |',
        '',
        'CALL OI અને volume વધે → ઘટના પહેલાં અસામાન્ય activity હોઈ શકે → ચોક્કસ contract અને સમાચારનો સમય ચકાસવો.',
        '',
        'પછી stock વધે → હકારાત્મક સંબંધ તપાસવો; ઘટે → નકારાત્મક સંબંધ તપાસવો; ડેટા અધૂરો હોય → નિર્ણય રોકવો.',
        '',
        'આ પાછલા ડેટાનો સંબંધ છે; ઘટનાએ જ ભાવ બદલ્યો અથવા અગાઉથી જાણ હતી એવું સાબિત થતું નથી.',
        '',
        f"Input events: {len(events)}. મોટા raw-price moves: {census.get('count', 0)}. આ movesમાં split/bonusની અસર હોઈ શકે.",
        '',
        '| Stock | ઘટના | દિવસ પહેલાં | સ્થિતિ | ચકાસેલા contracts | અધૂરા contracts |',
        '|---|---|---|---|---|---|',
    ]
    if calendar_status in ('KNOWN_INCOMPLETE', 'INVALID_COMPLETENESS'):
        missing = ', '.join(calendar_audit.get('knownMissingSessions',
                                             calendar_audit.get('known_missing_sessions', [])))
        lines.insert(2, f"> **Calendar અધૂરું છે:** {missing or 'ખાસ sessionsની ચકાસણી બાકી'}. "
                     "નજીકની lag/baseline ગણતરી ફરી કરવી જરૂરી છે. આ diagnostic પરિણામ છે.\n")
    if calendar_status == 'VERIFIED_WITH_DOCUMENTED_CROSSCHECK':
        lines.insert(2, '> Calendar: VERIFIED_WITH_DOCUMENTED_CROSSCHECK — નોંધેલા sources સાથે ચકાસેલું; દરેક exchange circularની સંપૂર્ણ તપાસનો દાવો નથી.\n')
    if report.get('studyClass') == 'EXPLORATORY_UNREVIEWED_EVENT_CANDIDATES':
        lines.insert(2, '> **અચકાસેલી news candidates:** કંપનીનું attribution અને ઘટનાની વિગતો સંપૂર્ણ ચકાસેલી નથી. આને verified event પરિણામ ન ગણવું.\n')
    event_rows = []
    contract_rows = []
    for entry in events:
        event = entry.get('event', {})
        for lag in ('2', '3', '5'):
            signal = entry.get('lags', {}).get(lag, {})
            row = dict(symbol=event.get('symbol'), eventDate=event.get('eventDate'),
                       eventId=event.get('id'), lag=lag, signalDate=signal.get('date'),
                       reactionSession=entry.get('reactionSession'),
                       eventReviewed=event.get('reviewed', False),
                       eventKnownAtSignal=signal.get('eventKnownAtSignal', 'UNKNOWN'),
                       status=signal.get('status', 'MISSING'),
                       primaryComparable=signal.get('primaryComparable', True),
                       calendarStatus=calendar_status,
                       evaluatedContracts=signal.get('evaluatedContracts', 0),
                       missingContracts=signal.get('missingContracts', 0),
                       sources=json.dumps(event.get('sourceUrls', []), ensure_ascii=False))
            for horizon in ('0', '1', '3', '5'):
                outcome = entry.get('outcomes', {}).get(horizon, {})
                row['rawStockReturn'+horizon] = outcome.get('closeReturnPct')
                row['actionStatus'+horizon] = outcome.get('corporateActionStatus', 'UNREVIEWED')
            event_rows.append(row)
            display_row = dict(row, status=row['status'] if row['primaryComparable'] else
                               row['status'] + ' (ખાસ session: મુખ્ય સરખામણી બહાર)')
            lines.append('| ' + ' | '.join(cell(display_row[k]) for k in
                         ('symbol', 'eventDate', 'lag', 'status', 'evaluatedContracts', 'missingContracts')) + ' |')
    lines.extend(['', '## સરખામણીના દિવસો', '',
                  'આ જ stocksના અલગ દિવસો પર પણ એ જ spike નિયમ તપાસ્યો છે. અધૂરી news યાદીને કારણે એ દિવસોમાં કોઈ ઘટના નહોતી એવું પ્રમાણિત નથી.',
                  '',
                  '| Lag | Event SPIKE / માપી શકાય એવા events | Control SPIKE / માપી શકાય એવા controls | Control missing / ખાસ session |',
                  '|---|---|---|---|'])
    for lag in ('2', '3', '5'):
        event_stats = report.get('summary', {}).get(lag, {})
        control = report.get('controlSummary', {}).get(lag, {})
        event_valid = event_stats.get('SPIKE', 0) + event_stats.get('NO_SPIKE', 0)
        control_valid = control.get('SPIKE', 0) + control.get('NO_SPIKE', 0)
        lines.append(f"| {lag} | {event_stats.get('SPIKE', 0)} / {event_valid} | "
                     f"{control.get('SPIKE', 0)} / {control_valid} | "
                     f"{control.get('MISSING', 0)} / {control.get('EXCLUDED_SPECIAL_SESSION', 0)} |")
    lines.extend(['', 'આ નાનું પસંદ કરેલું sample છે. ઘણા strikesમાંથી કોઈ એકમાં spike મળવો સામાન્ય હોઈ શકે; આ સરખામણીને accuracy અથવા સાબિત આગાહી ન ગણવી.',
                  '', '## ઘટનાઓના sources', ''])
    for entry in events:
        event = entry.get('event', {})
        lines.append(f"- {cell(event.get('symbol'))} · {cell(event.get('eventDate'))} · {cell(event.get('category'))}")
        for url in event.get('sourceUrls', []):
            if isinstance(url, str) and url.startswith(('https://', 'http://')):
                lines.append(f"  - <{url.replace(chr(10), '').replace('>', '%3E')}>")
    lines.extend(['', '## ઘટના પ્રમાણે વિગતો', ''])
    for entry in events:
        event = entry.get('event', {})
        lines.extend([
            f"### {cell(event.get('symbol'))} · {cell(event.get('eventDate'))}",
            '',
            cell(event.get('title') or event.get('summary')),
            '',
            f"ઘટનાની સ્થિતિ: {cell(event.get('status'))}. મૂળ પ્રકાશન: {cell(event.get('publishedAt'))}.",
            f"પ્રતિભાવ સત્ર: {cell(entry.get('reactionSession'))}. સમયનો આધાર: {cell(entry.get('timingBasis'))}.",
            '',
            '| સમય | Raw stock close ફેરફાર | Raw સૌથી ઊંચો ફેરફાર | Raw સૌથી નીચો ફેરફાર | સ્થિતિ |',
            '|---|---|---|---|---|',
        ])
        for horizon, outcome in entry.get('outcomes', {}).items():
            label = 'ઘટનાનું સત્ર' if str(horizon) == '0' else f'+{horizon} સત્ર'
            status = cell(outcome.get('status'))
            if outcome.get('knownCorporateActions'):
                status += ' · split/અન્ય action અસરગ્રસ્ત: સીધો નફો/નુકસાન ન ગણવો'
            else:
                status += ' · corporate actionsની પૂર્ણ ચકાસણી બાકી'
            lines.append('| ' + ' | '.join([
                label, percent(outcome.get('closeReturnPct')), percent(outcome.get('maxHighReturnPct')),
                percent(outcome.get('minLowReturnPct')), status]) + ' |')
        lines.extend(['', 'ફેરફારનો આધાર ઘટનાના પ્રતિભાવ સત્રની પહેલાંનો close છે. High/Low પર trade મળ્યો હતો એવો અર્થ નથી.', '',
                      '| પહેલાંના સત્ર | Expiry | Strike | CALL OI ફેરફાર | Volume / baseline | Option +1 | Option +3 | Option +5 |',
                      '|---|---|---|---|---|---|---|---|'])
        found = False
        for lag, signal in entry.get('lags', {}).items():
            for contract in signal.get('contracts', []):
                if contract.get('status') != 'SPIKE':
                    continue
                found = True
                exported = dict(symbol=event.get('symbol'), eventId=event.get('id'),
                                eventDate=event.get('eventDate'), reactionSession=entry.get('reactionSession'),
                                lag=lag, signalDate=signal.get('date'),
                                primaryComparable=signal.get('primaryComparable', True),
                                eventKnownAtSignal=signal.get('eventKnownAtSignal', 'UNKNOWN'),
                                calendarStatus=calendar_status)
                for key in ('expiry', 'strike', 'option_type', 'oiChangePct', 'volumeRatio',
                            'baselineCount', 'baselineVolumeMedian', 'previousOiDate',
                            'previousOi', 'currentOi', 'currentVolume', 'source_id', 'previousOiSourceId'):
                    exported[key] = contract.get(key)
                exported['baselineDates'] = json.dumps(contract.get('volumeBaselineDates', []))
                exported['baselineObservations'] = json.dumps(contract.get('volumeBaselineObservations', []))
                for horizon in ('1', '3', '5'):
                    forward = contract.get('optionCloseReturns', {}).get(horizon, {})
                    exported['rawOptionReturn' + horizon] = forward.get('returnPct')
                    exported['optionMissingReason' + horizon] = forward.get('reason')
                contract_rows.append(exported)
                ratio = contract.get('volumeRatio')
                values = [
                    str(lag), cell(contract.get('expiry')), cell(contract.get('strike')),
                    percent(contract.get('oiChangePct')),
                    f'{ratio:.2f}×' if isinstance(ratio, (int, float)) else 'ડેટા મળ્યો નથી']
                for horizon in ('1', '3', '5'):
                    option = contract.get('optionCloseReturns', {}).get(horizon, {})
                    values.append(percent(option.get('returnPct')) if option.get('returnPct') is not None
                                  else cell(option.get('reason', 'ડેટા મળ્યો નથી')))
                lines.append('| ' + ' | '.join(values) + ' |')
        if not found:
            lines.append('| — | — | — | માપી શકાય એવો joint spike મળ્યો નથી | coverage ચકાસવું | — | — | — |')
        lines.extend(['', 'Option ફેરફાર spike સત્રના closeથી માપ્યો છે; આ executable entry/exit અથવા net P&L નથી. Expiry, corporate action અથવા trade ન હોય તો ગણતરી ઉપલબ્ધ નથી.'])
        lines.extend(['', 'કારણ: સમાચાર અને ભાવફેર વચ્ચેનો સંબંધ તપાસવાનો છે; ચોક્કસ કારણ હજી સ્થાપિત નથી.', ''])
    lines.extend(['', '**આગળનું પગલું:** અધૂરા contracts, તારીખો, split/bonus અને સંબંધિત સમાચાર ચકાસ્યા પછી જ અંતિમ ગણતરી આપવી.', ''])
    (destination / 'report-gu.md').write_text('\n'.join(lines), encoding='utf-8')
    fields = ['symbol', 'eventDate', 'eventId', 'lag', 'signalDate', 'reactionSession',
              'eventReviewed', 'eventKnownAtSignal', 'status', 'primaryComparable', 'calendarStatus',
              'rawStockReturn0', 'actionStatus0', 'rawStockReturn1', 'actionStatus1',
              'rawStockReturn3', 'actionStatus3', 'rawStockReturn5', 'actionStatus5',
              'evaluatedContracts', 'missingContracts', 'sources']
    with (destination / 'event-lags.csv').open('w', newline='', encoding='utf-8-sig') as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(event_rows)
    contract_fields = ['symbol', 'eventId', 'eventDate', 'reactionSession', 'lag', 'signalDate',
                       'primaryComparable', 'eventKnownAtSignal', 'calendarStatus',
                       'expiry', 'strike', 'option_type', 'oiChangePct', 'volumeRatio',
                       'baselineCount', 'baselineVolumeMedian', 'previousOiDate', 'previousOi',
                       'currentOi', 'currentVolume', 'source_id', 'previousOiSourceId',
                       'baselineDates', 'baselineObservations',
                       'rawOptionReturn1', 'optionMissingReason1', 'rawOptionReturn3',
                       'optionMissingReason3', 'rawOptionReturn5', 'optionMissingReason5']
    with (destination / 'spike-contracts.csv').open('w', newline='', encoding='utf-8-sig') as stream:
        writer = csv.DictWriter(stream, fieldnames=contract_fields)
        writer.writeheader()
        writer.writerows(contract_rows)
    with (destination / 'investigation-queue.jsonl').open('w', encoding='utf-8') as stream:
        for row in census.get('rows', []):
            stream.write(json.dumps(dict(row, reviewStatus='PENDING_SOURCE_AND_CORPORATE_ACTION_REVIEW'),
                                    ensure_ascii=False, allow_nan=False) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--calendar-audit', help='Independent calendar audit JSON; known gaps invalidate final inference')
    args = parser.parse_args()
    calendar_audit = json.loads(Path(args.calendar_audit).read_text(encoding='utf-8-sig')) if args.calendar_audit else None
    render(json.loads(Path(args.input).read_text(encoding='utf-8-sig')), Path(args.out), calendar_audit)
