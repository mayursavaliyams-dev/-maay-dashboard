'use strict';
/**
 * oneside/store — the One-Side kit DATA STORE (vendor/oneside-kit/tools/daily/README.md), owned by the bot.
 *
 *   <root>/bars1m/<SYM>/<YYYY-MM-DD>.json   [{t (bar START, epoch ms), o,h,l,c,v}] 09:15→, one file per stock per day
 *   <root>/bars1m/NIFTY/<YYYY-MM-DD>.json   NIFTY 50 index
 *   <root>/news/<YYYY-MM-DD>.jsonl          {sym, t (RECEIVED, epoch ms), title, source}
 *   <root>/opt1m/<YYYY-MM-DD>/<name>.json   option 1-min bars (optional)
 *   <root>/bhav/…                           NSE F&O bhavcopy (kit fetch-bhav.js)
 *
 * RULES (kit): a minute with no trades = v: 0 (a flat bar at the previous close), never null; null volume = DATA_GAP.
 * Gaps are filled only BETWEEN the first and the last bar the exchange served — the end of a day is never
 * invented (Dhan's equity 1-min history stops at 15:14; those days end at 15:14, measured 2026-11-23).
 * A special session (e.g. Muhurat, < 300 bars) is stored but is NOT a "prior session" for ctx.
 * No broker call here; callers fetch. Atomic writes.
 */
const fs = require('fs');
const path = require('path');

const MIN = 60e3;
const IST = 330 * MIN;
const OPEN_MIN = 9 * 60 + 15;
const REGULAR_MIN_BARS = 300;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const istMinute = (ms) => Math.floor(((ms + IST) % 86400e3) / MIN);

/** clean + sort one day's bars; fill no-trade minutes inside the served range with v:0 flat bars */
function normalizeDay(bars, day) {
  const by = new Map();
  for (const b of bars || []) {
    if (!b || !isNum(b.t) || ![b.o, b.h, b.l, b.c].every(isNum)) continue;
    if (istDay(b.t) !== day) continue;
    const m = istMinute(b.t);
    if (m < OPEN_MIN || m >= 15 * 60 + 30) continue;
    by.set(b.t, { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: isNum(b.v) ? b.v : null });
  }
  const xs = [...by.values()].sort((a, b) => a.t - b.t);
  // T300: a served TAIL of no-trade bars (v:0, flat at the last close — 11-25 had 15:15-15:18 after the real 15:14
  // end) is not a session minute: drop it so the day ends at the last traded bar (kit noise band has no 15:15+).
  // Only v === 0 flat bars at the very end are dropped; null volume (DATA_GAP) and any traded bar are kept.
  while (xs.length > 1) {
    const z = xs[xs.length - 1], p = xs[xs.length - 2];
    if (z.v === 0 && z.o === p.c && z.h === p.c && z.l === p.c && z.c === p.c) xs.pop(); else break;
  }
  if (!xs.length) return [];
  const out = [xs[0]];
  for (let i = 1; i < xs.length; i++) {
    const prev = out[out.length - 1];
    for (let t = prev.t + MIN; t < xs[i].t; t += MIN) out.push({ t, o: prev.c, h: prev.c, l: prev.c, c: prev.c, v: 0 });
    out.push(xs[i]);
  }
  return out;
}

class Store {
  constructor(root) { this.root = root; }
  barFile(sym, day) { return path.join(this.root, 'bars1m', String(sym).toUpperCase(), `${day}.json`); }
  hasDay(sym, day) { return fs.existsSync(this.barFile(sym, day)); }
  readDay(sym, day) {
    try { const j = require('../safe-write').readJsonSync(this.barFile(sym, day), { fallback: null }); return Array.isArray(j) ? j : null; }
    catch (e) { throw new Error(`store: ${sym} ${day} unreadable: ${e.message}`); }
  }
  writeDay(sym, day, bars) {
    const xs = normalizeDay(bars, day);
    const f = this.barFile(sym, day);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    require('../safe-write').writeFileAtomicSync(f, JSON.stringify(xs));
    return xs.length;
  }
  /** the last `n` REGULAR sessions strictly before `day` that exist in the store, oldest first */
  priorSessions(sym, day, n) {
    const d = path.join(this.root, 'bars1m', String(sym).toUpperCase());
    let files = [];
    try { files = fs.readdirSync(d).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < day).sort(); } catch (_) { return []; }
    const out = [];
    for (let i = files.length - 1; i >= 0 && out.length < n; i--) {
      const bars = this.readDay(sym, files[i].slice(0, 10));
      if (bars && bars.length >= REGULAR_MIN_BARS) out.unshift(bars);
    }
    return out;
  }
  newsFile(day) { return path.join(this.root, 'news', `${day}.jsonl`); }
  appendNews(day, items) {
    if (!items.length) return 0;
    fs.mkdirSync(path.dirname(this.newsFile(day)), { recursive: true });
    fs.appendFileSync(this.newsFile(day), items.map((x) => JSON.stringify(x)).join('\n') + '\n');
    return items.length;
  }
  /** first news poll of the day (epoch ms), written once; items received before it are BACKLOG (ORDER-1725 #3) */
  pollStart(day, t) {
    const f = path.join(this.root, 'news', `${day}.pollstart`);
    try { const v = Number(fs.readFileSync(f, 'utf8')); if (Number.isFinite(v) && v > 0) return v; } catch (e) { if (e.code !== 'ENOENT') throw e; }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    require('../safe-write').writeFileAtomicSync(f, String(t));
    return t;
  }
  readNews(day) {
    try { return fs.readFileSync(this.newsFile(day), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  }
}

/** NSE trading days in [from, to], weekends and holidays skipped */
function tradingDays(from, to, isHoliday = () => false) {
  const out = [];
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 86400e3) {
    const d = new Date(t), iso = d.toISOString().slice(0, 10);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !isHoliday(iso)) out.push(iso);
  }
  return out;
}

module.exports = { Store, normalizeDay, tradingDays, istDay, istMinute, REGULAR_MIN_BARS, OPEN_MIN, MIN };
