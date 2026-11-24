'use strict';
// STEP 3b job schedule (INFO_ONLY, pure): which daily jobs are due now. Caller (server.js, later) runs them and
// calls markDone. No timers, no network here. Times are IST minutes-of-day; trading-day check is injected.
const JOBS = [
  { name: 'SEED', atMin: 9 * 60, untilMin: 9 * 60 + 14 },          // 09:00 seed from the last saved state, before the open
  { name: 'WRITER', atMin: 15 * 60 + 35, untilMin: 18 * 60 },      // 15:35 state writer from official candles
  { name: 'REPORT', atMin: 17 * 60, untilMin: 20 * 60 },           // 17:00 evening report
];
function istParts(ms) {
  const d = new Date(ms + 5.5 * 3600000);
  return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
// done: Set of "<date>:<NAME>" already run. Returns names due, in schedule order.
function dueJobs({ nowMs, isTradingDay, done = new Set() }) {
  const { date, min } = istParts(nowMs);
  if (typeof isTradingDay !== 'function' || !isTradingDay(date)) return [];
  return JOBS.filter((j) => min >= j.atMin && min <= j.untilMin && !done.has(`${date}:${j.name}`)).map((j) => j.name);
}
const key = (nowMs, name) => `${istParts(nowMs).date}:${name}`;
module.exports = { JOBS, dueJobs, key, istParts };
