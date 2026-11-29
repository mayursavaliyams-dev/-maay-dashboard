'use strict';
/**
 * tools/expiry-cycle.js — the tick-archive "expiry to expiry" window (owner 30-11-2026: "એક્સપાયરી ટુ એક્સપાયરી ડેટા
 * ડિલીટ કરવાનો રાખો, અત્યારે ડિલીટ ના કરો").
 *
 * NSE monthly F&O expiry = the last Tuesday of the month; when that is not a trading day, the trading day before it
 * (market-calendar.js decides, e.g. 24-11-2026 holiday → 23-11-2026).
 * Window kept: the last COMPLETE expiry cycle + the running one, i.e. every day AFTER the expiry before the last passed
 * one. Days on or before that expiry are "expired cycles".
 *   node tools/expiry-cycle.js [YYYY-MM-DD]  → JSON { today, lastExpiry, prevExpiry, keepAfter, nextExpiry }
 * Read only: prints dates, touches nothing.
 */
const MC = require('../market-calendar');

const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
function monthlyExpiry(y, m) {               // m 1..12
  const last = new Date(Date.UTC(y, m, 0));   // last day of month m
  let d = last.getUTCDate() - ((last.getUTCDay() - 2 + 7) % 7);   // last Tuesday
  let day = ymd(y, m, d), guard = 0;
  /* a year the calendar does not cover answers null: then only weekends are known (marked unverified) */
  const trading = (x) => { const t = MC.isExchangeTradingDay(x, 'NSE_FNO'); if (t === true || t === false) return t; const w = new Date(x + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6; };
  while (!trading(day) && guard++ < 10) { d--; day = ymd(y, m, d); }
  return day;
}
function cycle(today) {
  let [y, m] = today.split('-').map(Number);
  const list = [];
  for (let k = -3; k <= 1; k++) { let mm = m + k, yy = y; while (mm < 1) { mm += 12; yy--; } while (mm > 12) { mm -= 12; yy++; } list.push(monthlyExpiry(yy, mm)); }
  const passed = list.filter((e) => e < today), next = list.find((e) => e >= today) || null;
  const lastExpiry = passed[passed.length - 1] || null, prevExpiry = passed[passed.length - 2] || null;
  return { today, lastExpiry, prevExpiry, keepAfter: prevExpiry, nextExpiry: next, rule: 'keep days after prevExpiry (last full cycle + running cycle)' };
}

if (require.main === module) {
  const today = process.argv[2] && /^\d{4}-\d{2}-\d{2}$/.test(process.argv[2]) ? process.argv[2] : new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  process.stdout.write(JSON.stringify(cycle(today)) + '\n');
}
module.exports = { monthlyExpiry, cycle };
