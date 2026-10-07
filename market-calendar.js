'use strict';
/**
 * market-calendar — ONE list of NSE trading holidays for the whole bot (owner, 02-10-2026: "the market
 * is closed today, why does it show market open?"). Every "is the market open" check used to look only
 * at the weekday and the clock, so on Gandhi Jayanti the bot said MARKET_OPEN. Now they all ask here.
 *
 * The list is config/market-holidays.json (re-read when the file changes). A day not in the list is a
 * normal weekday — when next year's list is missing that is shown by yearCovered(), never guessed.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const FILE = path.join(__dirname, 'config', 'market-holidays.json');
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
let cache = { mtime: -1, at: 0, map: new Map(), special: [], years: new Set() };

function load(file = FILE) {
  const t = Date.now(); if (t - cache.at < 30e3 && cache.file === file) return cache;
  let mtime = 0; try { mtime = fs.statSync(file).mtimeMs; } catch (_) {}
  if (mtime === cache.mtime && cache.file === file) { cache.at = t; return cache; }
  const map = new Map(); let special = [];
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const h of j.holidays || []) { const d = typeof h === 'string' ? h : h.date; if (/^\d{4}-\d{2}-\d{2}$/.test(d)) map.set(d, (h && h.name) || 'holiday'); }
    special = (j.special || []).filter((s) => s && /^\d{4}-\d{2}-\d{2}$/.test(s.date));
  } catch (_) {}
  cache = { file, mtime, at: t, map, special, years: new Set([...map.keys()].map((d) => d.slice(0, 4))) };
  return cache;
}
const dayOf = (x) => (typeof x === 'string' ? x.slice(0, 10) : ymd(x instanceof Date ? x.getTime() : (x == null ? Date.now() : x)));
const isWeekend = (day) => { const w = new Date(day + 'T00:00:00Z').getUTCDay(); return w === 0 || w === 6; };

/** day 'YYYY-MM-DD' or ms / Date (IST day) */
function isHoliday(x) { return load().map.has(dayOf(x)); }
function holidayName(x) { return load().map.get(dayOf(x)) || null; }
function isTradingDay(x) { const d = dayOf(x); return !isWeekend(d) && !isHoliday(d); }
const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
function nextTradingDay(x) { let d = plus(dayOf(x), 1); for (let i = 0; i < 15 && !isTradingDay(d); i++) d = plus(d, 1); return d; }
function prevTradingDay(x) { let d = plus(dayOf(x), -1); for (let i = 0; i < 15 && !isTradingDay(d); i++) d = plus(d, -1); return d; }
function yearCovered(x) { return load().years.has(dayOf(x).slice(0, 4)); }
function list() { const c = load(); return { holidays: [...c.map.entries()].map(([date, name]) => ({ date, name })), special: c.special, years: [...c.years].sort() }; }
/** what the pages need for "today" */
function today(t = Date.now()) {
  const d = ymd(t);
  return { day: d, tradingDay: isTradingDay(d), holiday: holidayName(d), weekend: isWeekend(d), next: nextTradingDay(d), yearCovered: yearCovered(d) };
}

function mount(app) {
  if (!app || typeof app.get !== 'function') return;
  app.get('/api/market-calendar', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, ...today(), ...list() }); });
}

module.exports = { isHoliday, holidayName, isTradingDay, isWeekend, nextTradingDay, prevTradingDay, yearCovered, list, today, mount, _load: load, FILE };
