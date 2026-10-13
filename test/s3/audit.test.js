'use strict';
/** test/s3/audit.test.js — backtest-s3/audit-data.js pure checks (synthetic bars, offline, 0 Dhan calls). */
const assert = require('assert');
const A = require('../../backtest-s3/audit-data.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

/* IST 09:15 of a day → epoch seconds; minute k after it */
const t0 = (day) => Date.parse(`${day}T09:15:00+05:30`) / 1000;
const bar = (t, c, o = c, h = Math.max(o, c), l = Math.min(o, c)) => ({ t, o, h, l, c });
const session = (day, price, nBars = 375) => Array.from({ length: nBars }, (_, k) => bar(t0(day) + k * 60, price));

ok(A.barDefect(bar(0, 100)) === null, 'clean bar → no defect');
ok(A.barDefect({ t: 0, o: 100, h: 99, l: 98, c: 100 }) === 'badOHLC', 'high below open/close → badOHLC');
ok(A.barDefect({ t: 0, o: 100, h: 101, l: 100.5, c: 100 }) === 'badOHLC', 'low above open/close → badOHLC');
ok(A.barDefect({ t: 0, o: 0, h: 1, l: 0, c: 1 }) === 'nonPositive', 'zero price → nonPositive');
ok(A.barDefect({ t: 0, o: 1, h: null, l: 1, c: 1 }) === 'nonPositive', 'missing price → nonPositive');

ok(A.nearestStd(0.5) === 0.5 && A.nearestStd(0.498) === 0.5, 'ratio 0.5 / 0.498 → usual 0.5 (1:2 split or 1:1 bonus)');
ok(A.nearestStd(0.2) === 0.2 && A.nearestStd(0.667) === 0.667, 'ratio 0.2 → 0.2, 0.667 → 0.667');
ok(A.nearestStd(0.83) === null && A.nearestStd(1.2) === null, 'ratio 0.83 / 1.2 → not a usual split ratio');

{ // two clean sessions, no gap
  const r = A.auditBars([...session('2024-01-02', 100), ...session('2024-01-03', 101)]);
  ok(r.days === 2 && r.bars === 750 && r.shortDays === 0 && r.gaps.length === 0, 'two full sessions: 2 days, 750 bars, no short day, no gap');
  ok(r.first === '2024-01-02' && r.last === '2024-01-03', 'first/last session dates in IST');
  ok(r.preOpen === 0 && r.postClose === 0 && r.intraJumps === 0 && r.holes.length === 0, 'all bars 09:15–15:29, no jump, no hole');
}
{ // a 1:2 split overnight → gap at usual ratio 0.5
  const r = A.auditBars([...session('2024-01-02', 1000), ...session('2024-01-03', 500)]);
  ok(r.gaps.length === 1 && r.gaps[0].date === '2024-01-03' && r.gaps[0].ratio === 0.5 && r.gaps[0].std === 0.5 && r.gaps[0].hole === false, '1:2 split → one gap 2024-01-03, ratio 0.5, usual 0.5, not a hole');
}
{ // weekend (Fri → Mon) is not a hole; 2 months missing is a hole, and the price jump across it is marked hole
  const r = A.auditBars([...session('2024-01-05', 100), ...session('2024-01-08', 100), ...session('2024-03-08', 180)]);
  ok(r.holes.length === 1 && r.holes[0].from === '2024-01-08' && r.holes[0].to === '2024-03-08' && r.holes[0].calDays === 60, 'Fri→Mon no hole; 2024-01-08 → 2024-03-08 = one hole of 60 days');
  ok(r.gaps.length === 1 && r.gaps[0].hole === true && r.gaps[0].prevDate === '2024-01-08', '+80 % across the hole → gap marked hole (not a split signal)');
}
{ // weekend dates: a listed real session vs a mock Saturday
  const r = A.auditBars([...session('2024-01-19', 100), ...session('2024-01-20', 100), ...session('2021-09-24', 100), ...session('2021-09-25', 100, 148)]);
  ok(r.weekend.length === 2, 'two weekend dates found (Friday sessions not listed)');
  const w = Object.fromEntries(r.weekend.map((x) => [x.date, x]));
  ok(w['2024-01-20'].mock === false && w['2021-09-25'].mock === true, '2024-01-20 (DR session) real, 2021-09-25 mock');
  ok(w['2021-09-25'].bars === 148 && w['2021-09-25'].from === '09:15' && w['2021-09-25'].to === '11:42', 'weekend row: bars and first–last bar time');
  const CAL = require('../../backtest-s3/calendar-s3.js');
  ok(CAL.isMockSession('2026-02-01') === false && CAL.isMockSession('2022-04-09') === true && CAL.isMockSession('2022-04-08') === false, 'calendar: Budget Sunday real, 2022-04-09 mock, a Friday is never judged mock');
}
{ // a real 18 % gap up → gap without usual ratio
  const r = A.auditBars([...session('2024-01-02', 100), ...session('2024-01-03', 118)]);
  ok(r.gaps.length === 1 && r.gaps[0].std === null && r.gaps[0].mockPrev === false, '18 % gap up → gap listed, no usual ratio, previous session real');
}
{ // gap measured from a mock Saturday (fake prices) → marked mockPrev, shown (MOCK) in the report
  const r = A.auditBars([...session('2021-08-06', 1000), ...session('2021-08-07', 1170, 120), ...session('2021-08-09', 940)]);
  const g = r.gaps.find((x) => x.date === '2021-08-09');
  ok(g && g.prevDate === '2021-08-07' && g.mockPrev === true, 'Mon after mock Sat 2021-08-07 → gap marked mockPrev');
  const md = A.report([{ sym: 'X', files: 1, empty: 0, unreadable: 0, dup: 0, conflict: 0, ...r }], null, '2026-10-13 21:30');
  ok(/\| X \| 2021-08-09 \| 2021-08-07 \(MOCK\) \|/.test(md), 'report: previous session shown as (MOCK)');
}
{ // short session + out-of-session bar + one-minute jump + a broken bar
  const s = session('2024-01-02', 100, 200);
  s.push(bar(t0('2024-01-02') + 400 * 60, 100));               // 15:55 → outside session
  s[50] = bar(s[50].t, 112);                                    // +12 % one-minute move (and back)
  s[60] = { t: s[60].t, o: 100, h: 90, l: 89, c: 100 };          // broken OHLC
  const r = A.auditBars(s);
  ok(r.shortDays === 1, '201-bar session → short day');
  ok(r.postClose === 1 && r.preOpen === 0, 'bar at 15:55 → after 15:29');
  ok(r.intraJumps === 2, '+12 % and back → two one-minute jumps');
  ok(r.badOHLC === 1 && r.bars === 201, 'broken bar counted (bars = all bars incl. defective)');
}
{ // merge: same minute in two files, one with another close
  const f1 = { t: [1, 2], o: [1, 1], h: [1, 1], l: [1, 1], c: [1, 1] };
  const f2 = { t: [2, 3], o: [1, 1], h: [2, 1], l: [1, 1], c: [2, 1] };
  const m = A.mergeRaw([f1, f2]);
  ok(m.bars.length === 3 && m.dup === 1 && m.conflict === 1, 'merge: 3 unique minutes, 1 duplicate, 1 conflict');
  ok(m.bars[1].c === 2, 'merge: later file wins (as data.js)');
}
{ // option file
  const t = t0('2024-01-02');
  const z = { bars: 3, t: [t, t + 60, t + 60], o: [10, 11, 0], h: [10, 11, 1], l: [10, 11, 0], c: [10, 11, 1], spot: [22000, 0, 22000], strike: [22000, 22100, 24000] };
  const r = A.auditOption(z);
  ok(r.dupT === 1 && r.nonPositive === 1 && r.noSpot === 1 && r.farStrike === 1 && r.noStrike === 0, 'option file: dup minute, zero price, missing spot, strike 9 % from spot');
}
{ // report renders without options and with options
  const md = A.report([{ sym: 'X', files: 1, empty: 0, unreadable: 0, dup: 0, conflict: 0, ...A.auditBars(session('2024-01-02', 100)) }], null, '2026-10-13 18:40');
  ok(/# S3 data-quality audit — 2026-10-13 18:40 IST/.test(md) && /\| X \| 2024-01-02 \| 2024-01-02 \| 1 \| 375 \|/.test(md) && !/Index options/.test(md), 'report: header, per-symbol row, no options section when null');
  ok(/Data holes > 7 calendar days \(0\)/.test(md) && /\| after 15:29 \| 0 \|/.test(md), 'report: holes section and after-15:29 row');
}
console.log(`audit.test: ${n} passed`);
