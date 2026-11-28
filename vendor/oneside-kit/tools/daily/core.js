'use strict';
// Daily learning report + backtest core. Pure file I/O over a simple DATA STORE (see README.md). No broker calls.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const K = require('../..');
const IST = 19800000;
const dayOf = t => new Date(t + IST).toISOString().slice(0, 10);
const hhmm = t => K.istHHMM(t);
const fmtT = t => new Date(t + IST).toISOString().slice(11, 16);

// ---------- store ----------
const INDEX = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50'];
function listSymbols(data) { return fs.readdirSync(path.join(data, 'bars1m')).filter(s => !INDEX.includes(s)).sort(); }
function listDays(data, sym) {
  const d = path.join(data, 'bars1m', sym);
  return fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => f.slice(0, 10)).sort() : [];
}
function loadBars(data, sym, day) {
  const f = path.join(data, 'bars1m', sym, day + '.json');
  if (!fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, 'utf8')).filter(b => { const m = K.minuteOfSession(b.t); return m >= 0 && m < 375; });
}
function dailyBar(bars) {
  return { o: bars[0].o, h: Math.max(...bars.map(b => b.h)), l: Math.min(...bars.map(b => b.l)), c: bars[bars.length - 1].c };
}

// ---------- NSE F&O bhavcopy (UDiFF csv, inside .zip or plain .csv) ----------
function unzipFirst(buf) { // minimal: first file of a zip (stored or deflate)
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error('not a zip');
  const method = buf.readUInt16LE(8), csize = buf.readUInt32LE(18), nlen = buf.readUInt16LE(26), xlen = buf.readUInt16LE(28);
  const start = 30 + nlen + xlen;
  let size = csize;
  if (size === 0) { // data descriptor: find central directory entry
    const cd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); size = buf.readUInt32LE(cd + 20);
  }
  const body = buf.subarray(start, start + size);
  return method === 0 ? body : zlib.inflateRawSync(body);
}
function loadBhav(data, day) {
  const dir = path.join(data, 'bhav'); const key = day.replace(/-/g, '');
  if (!fs.existsSync(dir)) return null;
  const f = fs.readdirSync(dir).find(n => n.includes(key));
  if (!f) return null;
  const buf = fs.readFileSync(path.join(dir, f));
  const text = (f.endsWith('.zip') ? unzipFirst(buf) : buf).toString('utf8');
  const lines = text.split(/\r?\n/).filter(Boolean); const head = K.instruments.parseCsvLine(lines[0]);
  const ix = Object.fromEntries(head.map((h, i) => [h, i]));
  const fut = {}, opt = {};
  for (let i = 1; i < lines.length; i++) {
    const r = K.instruments.parseCsvLine(lines[i]); const tp = r[ix.FinInstrmTp]; const s = r[ix.TckrSymb]; const ex = r[ix.XpryDt];
    const num = k => Number(r[ix[k]]);
    const row = { name: r[ix.FinInstrmNm], expiry: ex, open: num('OpnPric'), high: num('HghPric'), low: num('LwPric'), close: num('ClsPric'),
      prev: num('PrvsClsgPric'), oi: num('OpnIntrst'), doi: num('ChngInOpnIntrst'), vol: num('TtlTradgVol'), under: num('UndrlygPric') };
    if (tp === 'STF' || tp === 'IDF') ((fut[s] ??= {})[ex] = row);
    else if (tp === 'STO' || tp === 'IDO') { row.strike = num('StrkPric'); row.type = r[ix.OptnTp]; (((opt[s] ??= {})[ex] ??= []).push(row)); }
  }
  return { fut, opt };
}
const pct = (a, b) => (b > 0 && Number.isFinite(a)) ? Math.round(1000 * (a / b - 1)) / 10 : null;
const oiPct = r => (r && r.oi - r.doi > 0) ? Math.round(1000 * r.doi / (r.oi - r.doi)) / 10 : null;

// ---------- news (BEFORE / AFTER / NONE) ----------
// news file: <data>/news/<YYYY-MM-DD>.jsonl, one {sym, t (epoch ms), title, source} per line.
function loadNews(data, days) { // days: any list of YYYY-MM-DD; loads every calendar day from 5 days before the first
  const out = {}; if (!days.length) return out;
  const all = []; const s0 = [...days].sort(); for (let d = new Date(s0[0] + 'T00:00:00Z'), e = new Date(s0[s0.length - 1] + 'T00:00:00Z'), k = d.setUTCDate(d.getUTCDate() - 5); d <= e; d.setUTCDate(d.getUTCDate() + 1)) all.push(d.toISOString().slice(0, 10));
  for (const d of all) {
    const f = path.join(data, 'news', d + '.jsonl'); if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue; let x; try { x = JSON.parse(line); } catch { continue; }
      if (x && x.sym && Number.isFinite(x.t)) (out[x.sym] ??= []).push(x);
    }
  }
  return out;
}
// BEFORE = news for that stock from previous session close (15:30) up to the alert; AFTER = news within 60 min after.
function newsTag(items, t, prevCloseT, afterMin = 60) {
  if (!items || !items.length) return { tag: 'NONE', item: null, minutes: null };
  const before = items.filter(x => x.t <= t && x.t >= prevCloseT).sort((a, b) => b.t - a.t);
  if (before.length) return { tag: 'BEFORE', item: before[0], minutes: Math.round((t - before[0].t) / 60000), count: before.length };
  const after = items.filter(x => x.t > t && x.t <= t + afterMin * 60000).sort((a, b) => a.t - b.t);
  if (after.length) return { tag: 'AFTER', item: after[0], minutes: Math.round((after[0].t - t) / 60000), count: after.length };
  return { tag: 'NONE', item: null, minutes: null };
}

// ---------- replay one stock-day through the kit ----------
function replay(sym, day, bars, priorSessions, priorDaily) {
  const ctx = { atr: K.atrWilder(priorDaily.slice(-30)), sigma: K.noiseSigma(priorSessions, 14), priorSessions: priorSessions.slice(-20), sectorShare: null };
  const sm = new K.ContinuousState(sym); const ev = [];
  for (let i = 0; i < bars.length; i++) {
    const f = K.computeFeatures(bars.slice(0, i + 1), ctx); if (!f) continue;
    const r = sm.step(f, hhmm(f.t));
    if (r.event) ev.push({ ...r.event, i, rv: f.relVolume, alertT: bars[i].t + 60000 }); // alert at bar CLOSE
  }
  return { ctx, ev };
}
// outcome from entry = open of next 1-min bar, in daily-ATR units; u = 0.5 ATR stop for the 'trend' trade
function outcome(bars, i, dir, atr, cost = 0.0006) {
  const j = i + 1; if (j >= bars.length || !atr) return null;
  const en = bars[j].o; const after = bars.slice(j);
  const best = dir > 0 ? Math.max(...after.map(b => b.h)) : Math.min(...after.map(b => b.l));
  const worst = dir > 0 ? Math.min(...after.map(b => b.l)) : Math.max(...after.map(b => b.h));
  const close = bars[bars.length - 1].c; const u = 0.5 * atr;
  let trend = null, exit = close, exitT = bars[bars.length - 1].t;
  for (const b of after) {
    if ((dir > 0 && b.l <= en - u) || (dir < 0 && b.h >= en + u)) { trend = -1; exit = en - dir * u; exitT = b.t; break; }
    if (hhmm(b.t) >= 1515) { trend = dir * (b.c - en) / u; exit = b.c; exitT = b.t; break; }
  }
  if (trend === null) trend = dir * (close - en) / u;
  return { entry: en, entryT: bars[j].t, mfeATR: dir * (best - en) / atr, maeATR: dir * (worst - en) / atr, closeATR: dir * (close - en) / atr,
    trendR: trend - cost * en / u, exit, exitT };
}
module.exports = { INDEX, dayOf, fmtT, hhmm, listSymbols, listDays, loadBars, dailyBar, loadBhav, unzipFirst, loadNews, newsTag, replay, outcome, pct, oiPct };
