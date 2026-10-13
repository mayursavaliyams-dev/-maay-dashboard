'use strict';
/**
 * backtest-s3/price-basis.js — T195 probe: on which price basis is the Dhan stock 1-min history?
 * Compares the 1-min last close of a session with the NSE equity bhavcopy close of the same day (raw exchange
 * price). ratio = 1-min close ÷ bhav close; 1.000 = raw; 0.5 = adjusted for a later 1:1 bonus / 1:2 split.
 * 0 Dhan calls. Usage: node backtest-s3/price-basis.js SYM [SYM …] [--every 60]   (one sample every N sessions)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const D = require('./data.js');

const EQ = path.join(__dirname, '..', 'bt-data', 'bhav-equity');

function eqClose(day, sym) {
  const f = path.join(EQ, `eq-${day.replace(/-/g, '')}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n');
  const h = lines[0].split(',').map((s) => s.trim().toLowerCase());
  const iS = h.findIndex((k) => k === 'sym' || k === 'symbol' || k === 'tckrsymb');
  const iSer = h.findIndex((k) => k === 'series' || k === 'sctysrs');
  const iC = h.findIndex((k) => k === 'close' || k === 'clspric');
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    if (c[iS] === sym && (iSer < 0 || c[iSer].trim() === 'EQ')) return +c[iC];
  }
  return null;
}

/** rows {day, close1m} → [{day, close1m, bhav, ratio}] where the bhav close exists */
function compare(rows, bhavOf) {
  const out = [];
  for (const r of rows) { const b = bhavOf(r.day); if (b > 0) out.push({ ...r, bhav: b, ratio: Math.round((r.close1m / b) * 10000) / 10000 }); }
  return out;
}

/** sampled [{day, ratio}] → segments of one basis: [{from, to, ratio, n}] (a new segment when the ratio moves > 2 %) */
function segments(cmp) {
  const seg = [];
  for (const r of cmp) {
    const s = seg[seg.length - 1];
    if (s && Math.abs(r.ratio / s.ratio - 1) <= 0.02) { s.to = r.day; s.n++; } else seg.push({ from: r.day, to: r.day, ratio: r.ratio, n: 1 });
  }
  return seg;
}

/* --all: every stock in data-s3/min1 → data-s3/price-basis.json {at, every, rows:[{sym, segments, raw}]} */
function all(every) {
  const syms = fs.readdirSync(path.join(D.DS3, 'min1')).filter((s) => !D.INDICES.includes(s)).sort();
  const rows = [];
  for (const sym of syms) {
    const last = new Map();
    for (const [day, bars] of D.minutes(sym).days) last.set(day, bars[bars.length - 1].c);
    const days = [...last.keys()].sort();
    const seg = segments(compare(days.filter((_, i) => i % every === 0 || i === days.length - 1).map((day) => ({ day, close1m: last.get(day) })), (d) => eqClose(d, sym)));
    const raw = seg.every((s) => Math.abs(s.ratio - 1) <= 0.02);
    rows.push({ sym, raw, segments: seg });
    console.log(`${sym} ${raw ? 'raw' : seg.map((s) => `${s.from}→${s.to} ×${s.ratio}`).join(' | ')}`);
  }
  fs.writeFileSync(path.join(D.DS3, 'price-basis.json'), JSON.stringify({ at: new Date().toISOString(), every, rows }, null, 1));
  console.log(`stocks ${rows.length}, raw basis ${rows.filter((r) => r.raw).length}, mixed ${rows.filter((r) => !r.raw).length}`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--all')) { const ei = args.indexOf('--every'); return all(ei >= 0 ? +args[ei + 1] : 20); }
  const ei = args.indexOf('--every'); const every = ei >= 0 ? +args[ei + 1] : 60;
  const syms = args.filter((a, i) => !a.startsWith('--') && (ei < 0 || i !== ei + 1));
  for (const sym of syms) {
    const last = new Map();
    for (const [day, bars] of D.minutes(sym).days) last.set(day, bars[bars.length - 1].c);
    const days = [...last.keys()].sort();
    const rows = days.filter((_, i) => i % every === 0 || i === days.length - 1).map((day) => ({ day, close1m: last.get(day) }));
    for (const r of compare(rows, (d) => eqClose(d, sym))) console.log(`${sym} ${r.day} 1m ${r.close1m} bhav ${r.bhav} ratio ${r.ratio}`);
  }
}

if (require.main === module) main();
module.exports = { compare, eqClose, segments };
