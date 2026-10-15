'use strict';
/** test/s3/audit-options.test.js — backtest-s3/audit-options.js pure checks (T241; synthetic files, offline, 0 Dhan calls). */
const assert = require('assert');
const A = require('../../backtest-s3/audit-options.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const t0 = (day) => Date.parse(`${day}T09:15:00+05:30`) / 1000;
const file = (days, perDay = 3) => { const t = []; for (const d of days) for (let k = 0; k < perDay; k++) t.push(t0(d) + k * 60); return { bars: t.length, t }; };

ok(JSON.stringify(A.parseName('CE_-3_2025-09-01_2025-09-30.json.gz')) === JSON.stringify({ type: 'CE', off: -3, from: '2025-09-01', to: '2025-09-30' }), 'file name → type, offset, window');
ok(A.parseName('CE_0_2025-09-01_2025-09-30.json.gz.tmp') === null && A.parseName('x.json.gz') === null, 'temp / foreign names → null');

/* 2025-09-01 is a Monday */
ok(A.piecesCover([['2025-09-01', '2025-09-03'], ['2025-09-04', '2025-09-06'], ['2025-09-08', '2025-09-08']], '2025-09-01', '2025-09-08'), 'consecutive pieces, weekend-only 09-07 skipped → covers');
ok(!A.piecesCover([['2025-09-01', '2025-09-03'], ['2025-09-05', '2025-09-08']], '2025-09-01', '2025-09-08'), 'Thursday 09-04 not asked → does not cover');
ok(!A.piecesCover([['2025-09-01', '2025-09-03'], ['2025-09-03', '2025-09-08']], '2025-09-01', '2025-09-08'), 'overlapping pieces → does not cover');
ok(!A.piecesCover([['2025-09-01', '2025-09-03']], '2025-09-01', '2025-09-08'), 'window end not reached → does not cover');

const S = ['2025-09-01', '2025-09-02', '2025-09-03', '2025-09-04'];
{
  const r = A.auditFile(file(S), '2025-09-01', '2025-09-30', S, '2020-01-01');
  ok(r.days === 4 && r.missing.length === 0 && r.backwards === 0 && r.dupT === 0 && r.expected === 4, 'every session present, in order → clean');
}
{
  const r = A.auditFile(file(['2025-09-01', '2025-09-03', '2025-09-04']), '2025-09-01', '2025-09-30', S, '2020-01-01');
  ok(r.missing.length === 1 && r.missing[0] === '2025-09-02', 'a session with no option bar is listed as missing');
}
{
  const z = file(['2025-09-01']); z.t.splice(1, 0, z.t[1]); z.bars++;
  const r = A.auditFile(z, '2025-09-01', '2025-09-30', S.slice(0, 1), '2020-01-01');
  ok(r.dupT === 1 && r.backwards === 0, 'the same minute twice (two series in one minute) → dupT');
}
{
  const r = A.auditFile(file(['2025-09-03', '2025-09-04']), '2025-09-01', '2025-09-30', S, '2025-09-03');
  ok(r.missing.length === 0 && r.expected === 2, 'sessions before the series\' first option bar are not expected');
}
{
  const z = file(S); z.fetchedAt = '2025-09-03T14:30:00.000Z'; // 20:00 IST on 09-03 → sessions up to 09-02 expected
  const r = A.auditFile(file(['2025-09-01', '2025-09-02']), '2025-09-01', '2025-09-30', S, '2020-01-01');
  const r2 = A.auditFile({ ...file(['2025-09-01', '2025-09-02']), fetchedAt: z.fetchedAt }, '2025-09-01', '2025-09-30', S, '2020-01-01');
  ok(r.missing.length === 2 && r2.missing.length === 0 && r2.expected === 2, 'sessions on/after the fetch day are not expected');
}
{
  const r = A.auditFile(file(['2025-09-01', '2025-09-05']), '2025-09-01', '2025-09-30', S.slice(0, 1), '2020-01-01');
  ok(r.foreign.length === 1 && r.foreign[0] === '2025-09-05', 'option bars on a date with no underlying session → foreign');
}
console.log(`audit-options: ${n} passed`);
