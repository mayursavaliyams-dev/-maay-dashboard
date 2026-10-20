'use strict';
/** test/s3/lake-quality.test.js — backtest-s3/lake/quality.js pure checks (T252; synthetic dates, offline, 0 network). */
const assert = require('assert');
const Q = require('../../backtest-s3/lake/quality.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

ok(Q.dateOf('fo02JAN2012bhav.csv.zip') === '2012-01-02', 'legacy fo name → date');
ok(Q.dateOf('BhavCopy_NSE_FO_0_0_0_20240708_F_0000.csv.zip') === '2024-07-08', 'UDiFF name → date');
ok(Q.dateOf('fao_participant_oi_02012012.csv') === '2012-01-02' && Q.dateOf('MTO_02012012.DAT') === '2012-01-02', 'poi / mto names → date');
ok(Q.dateOf('absent.json') === null && Q.dateOf('fo02XYZ2012bhav.csv.zip') === null, 'foreign names → null');

const S = ['2012-12-28', '2012-12-31', '2013-01-01', '2013-01-02', '2013-01-03', '2013-01-04'];
{
  const r = Q.coverage(new Set(S), S, { from: '2012-01-01', to: '2013-01-04' }, [2012, 2013]);
  ok(r.coverage[2012].pct === 100 && r.coverage[2013].pct === 100 && r.gaps.length === 0, 'every session held → 100 %, no gaps');
}
{
  const r = Q.coverage(new Set(['2012-12-28', '2013-01-01', '2013-01-04']), S, { from: '2012-01-01', to: '2013-01-04' }, [2012, 2013], { '2012-12-31': 404, '2013-01-02': 404, '2013-01-03': 0 });
  ok(r.coverage[2012].days === 1 && r.coverage[2012].expected === 2 && r.coverage[2012].pct === 50, '2012: 1 of 2 sessions → 50 %');
  ok(r.coverage[2013].pct === 50, '2013: 2 of 4 → 50 %');
  ok(r.gaps.length === 3 && r.gaps[0].from === '2012-12-31' && r.gaps[0].why === 'archive 404', 'gap reason from absent.json (404)');
  ok(r.gaps[1].from === '2013-01-02' && r.gaps[1].to === '2013-01-02' && r.gaps[2].why === 'archive HTTP 0', 'different reasons are separate gaps, oldest first');
}
{
  const r = Q.coverage(new Set(['2012-12-28']), S, { from: '2012-01-01', to: '2013-01-04' }, [2012, 2013]);
  ok(r.gaps.length === 1 && r.gaps[0].from === '2012-12-31' && r.gaps[0].to === '2013-01-04' && /^not asked/.test(r.gaps[0].why),'consecutive sessions with the same reason merge into one range (across the year end)');
}
{
  const r = Q.coverage(new Set(['2012-12-28', '2012-12-31']), S, { from: '2012-01-01', to: '2012-12-31' }, [2012, 2013]);
  ok(r.coverage[2012].pct === 100 && r.coverage[2013].pct === null && r.coverage[2013].days === null && r.gaps.length === 0, 'days after the last asked day are NOT gaps; that year is null, never 0');
}
{
  const r = Q.coverage(new Set(), S, null, [2012, 2013]);
  ok(r.coverage[2012].pct === null && r.gaps.length === 0, 'nothing asked yet → null coverage, no gaps');
}
{
  const c = Q.sessionsOf(['2012-01-02', '2012-01-03', '2012-01-04', '2012-01-05'], new Set(['2012-01-02', '2012-01-04', '2012-01-07']), '2012-01-07');
  ok(c.sessions.join() === '2012-01-02,2012-01-03,2012-01-04,2012-01-05,2012-01-07', 'sessions = calendar ∪ fo days');
  ok(c.foOnly.join() === '' && c.calendarOnly.join() === '2012-01-03,2012-01-05', 'beyond the calendar end a fo day is not a disagreement; calendar day without fo is listed');
}
{
  const c = Q.sessionsOf(['2012-01-02', '2012-01-09'], new Set(['2012-01-02', '2012-01-07', '2012-01-09']), '2012-01-09');
  ok(c.foOnly.join() === '2012-01-07', 'a fo-only day (special session) inside both ranges is listed');
}
{
  const md = Q.toMd({ asOfDay: '2026-10-15', asOf: 'x', stale: true, staleWhy: 'T250 in progress', years: [2012], sessionsSource: 's', calendarCheck: { foOnly: [], calendarOnly: [] },
    datasets: [{ id: 'fo', layer: 'raw', askedThrough: '2012-06-19', coverage: { 2012: { days: 3, expected: 4, pct: 75 } }, gaps: [{ from: '2012-03-02', to: '2012-03-02', why: 'archive 404' }] },
      { id: 'cm', layer: 'raw', askedThrough: null, coverage: { 2012: { days: null, expected: null, pct: null } }, gaps: [] }] });
  ok(/PARTIAL — T250 in progress/.test(md) && /\| fo \| raw \| 2012-06-19 \| 75 \(3\/4\) \|/.test(md) && /\| cm \| raw \| — \| — \|/.test(md), 'md: PARTIAL banner, pct with n, null as —');
}
{
  const s = ['2014-08-28', '2014-08-29', '2014-09-01'];
  ok(Q.lastSessionBy(s, '2014-08-31') === '2014-08-29' && Q.lastSessionBy(s, '2014-08-27') === null, 'a weekend target end is met by the session before it (cm asked through 08-29 of 08-31 = complete)');
}
{
  const raws = { fo: { dates: new Set(['2021-03-31']), absent: { '2021-03-30': 404 } }, poi: { dates: new Set(['2014-02-24']), absent: {} }, cm: { dates: new Set(), absent: {} } };
  ok(Q.l1Why('opt_daily', '2021-03-30', raws) === 'no L1 row — raw fo archive 404' && Q.l1Why('fut_daily', '2021-03-30', raws) === 'no L1 row — raw fo archive 404', 'L1 gap named from its raw source (fo 404)');
  ok(Q.l1Why('participant_oi', '2014-02-24', raws) === 'no L1 row — raw poi file present, 0 rows read', 'raw file present but no L1 row → a parse problem, said so');
  ok(Q.l1Why('cash_daily', '2014-03-03', raws) === 'no L1 row — raw cm not asked' && Q.l1Why('cash_daily', '2015-02-28', raws) === 'no L1 row — no bt-data/bhav-equity file that day', 'cash_daily: raw cm to 2014-08, bhav-equity after');
  const r = Q.coverage(new Set(['2021-03-31']), ['2021-03-30', '2021-03-31'], { from: '2021-01-01', to: '2021-03-31' }, [2021], (d) => Q.l1Why('opt_daily', d, raws));
  ok(r.coverage[2021].pct === 50 && r.gaps[0].why === 'no L1 row — raw fo archive 404', 'coverage takes a reason function for L1 tables');
}
{
  ok(/not run \(--no-l1\)/.test(Q.checksMd(null).join('\n')) && /not run: boom/.test(Q.checksMd({ error: 'boom' }).join('\n')), 'L2 checks: missing → the reason, never an empty section');
  const k = { seam: { legacyLast: '2024-07-05', udiffFirst: '2024-07-08', futstkBoth: 2, futstkOnlyLegacy: 0, futstkOnlyUdiff: 0, rows: { fut_daily: { '2024-07-05': 5, '2024-07-08': 5 }, opt_daily: { '2024-07-05': 9, '2024-07-08': 8 } },
    lotCompared: 2, lotSame: 1, lotDiffer: ['ABC 5425→5400'], nearFutCloseMovePct: { median: 1, max: 2 } },
  survivorship: { lastDay: '2026-10-14', symbolsEver: 3, left: 1, stillIn: 2, symbolsPerYear: { 2012: 3 } },
  outliers: { rule: 'r', stockDays: 10, flagged: 1, down: 1, up: 0, notComparedGap: 0, explained: null, explainedWhy: 'no corp_actions' } };
  const md = Q.checksMd(k).join('\n');
  ok(/same on 1 of 2 stocks; differ: ABC 5425→5400/.test(md) && /3 stocks were ever in F&O; 1 LEFT/.test(md) && /explained = NULL — no corp_actions/.test(md), 'L2 checks md: lot inferred vs stated, survivorship kept, unexplained outliers say NULL + why');
}
console.log(`lake-quality: ${n}/${n} passed`);
