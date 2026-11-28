'use strict';
// STEP 3b: fetchCloses(sym, tf) for ema-fast/writer.js from an injected history object (dhan-history shape:
// intraday(sym,{interval:'1',from,to}) -> [{ts(ms), close}]). 1m bars are folded into complete 3m/5m/15m buckets
// aligned to 09:15 IST; an incomplete bucket is dropped (never guessed). INFO_ONLY, no network of its own.
const IST = 19800000, OPEN_MIN = 9 * 60 + 15;
const TF = { '3m': 3, '5m': 5, '15m': 15 };

function istDay(ms) { return new Date(ms + IST).toISOString().slice(0, 10); }

function foldCloses(rows, n) {
  const byDay = new Map();
  for (const r of rows || []) {
    const ms = Number(r && r.ts), c = Number(r && r.close);
    if (!Number.isFinite(ms) || !Number.isFinite(c) || c <= 0) continue;
    const d = new Date(ms + IST), m = d.getUTCHours() * 60 + d.getUTCMinutes();
    if (m < OPEN_MIN || m >= 15 * 60 + 30) continue;           // regular session only
    const day = istDay(ms), k = Math.floor((m - OPEN_MIN) / n);
    const key = day + '|' + k;
    let b = byDay.get(key);
    if (!b) { b = { day, k, mins: new Map() }; byDay.set(key, b); }
    b.mins.set(m, { ms, c });
  }
  return [...byDay.values()]
    .filter((b) => b.mins.size === n)                          // full buckets only
    .sort((a, b) => (a.day === b.day ? a.k - b.k : a.day < b.day ? -1 : 1))
    .map((b) => [...b.mins.entries()].sort((x, y) => y[0] - x[0])[0][1].c);
}

function makeFetchCloses({ history, today, lookbackDays = 6 }) {
  if (!history || typeof history.intraday !== 'function') throw new Error('history.intraday required');
  return async function fetchCloses(sym, tf) {
    const n = TF[tf];
    if (!n) return null;
    const to = typeof today === 'function' ? today() : today;
    const from = istDay(Date.parse(to + 'T00:00:00+05:30') - lookbackDays * 86400000);
    const rows = await history.intraday(sym, { interval: '1', from, to });
    const closes = foldCloses(rows, n);
    return closes.length ? closes : null;
  };
}
module.exports = { makeFetchCloses, foldCloses };
