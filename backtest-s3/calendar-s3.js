'use strict';
/**
 * backtest-s3/calendar-s3.js — which weekend dates in the Dhan 1-min history are REAL sessions.
 * MEASURED 2026-10-13 (reports/s3/data-quality-2026-10-13.md): Dhan serves bars on weekend dates where NSE/BSE held
 * no real session — mock-trading / test Saturdays 2021-08 → 2022-04 with odd hours (00:00–00:59, 02:14–18:00,
 * 10:00–16:46) and prices that do not join the sessions around them (NIFTY 2021-09-25 close 19,145 between two
 * 17,853 sessions). Real weekend sessions are a short public list (exchange circulars); every other weekend date
 * is MOCK. Weekdays are not judged here (a weekday cannot be told apart this way).
 * Used by data.js only when S3_DROP_MOCK=1 (sensitivity; the frozen v1 runs keep every date).
 */
const REAL_WEEKEND = new Map([
  ['2020-02-01', 'Union Budget (Saturday)'],
  ['2023-11-12', 'Diwali Muhurat (Sunday, 18:15–19:15)'],
  ['2024-01-20', 'special live session from the DR site (Saturday)'],
  ['2024-03-02', 'special live session from the DR site (Saturday, 09:15–12:30)'],
  ['2024-05-18', 'special live session from the DR site (Saturday, 09:15–12:30)'],
  ['2025-02-01', 'Union Budget (Saturday)'],
  ['2026-02-01', 'Union Budget (Sunday)'],
]);
const dow = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
const isWeekend = (date) => { const w = dow(date); return w === 0 || w === 6; };
/** true = a weekend date that is not a listed real session (mock / test data) */
const isMockSession = (date) => isWeekend(date) && !REAL_WEEKEND.has(date);

module.exports = { REAL_WEEKEND, isWeekend, isMockSession };
