#!/usr/bin/env node
'use strict';
/**
 * tools/early915.js — EARLY MOMENTUM 09:15–09:30, offline / after-close CLI (INFO_ONLY, no orders, no AI).
 *
 *   node tools/early915.js levels --day YYYY-MM-DD          build + save data/early915/levels-<day>.json
 *   node tools/early915.js replay --day YYYY-MM-DD [--c1]   replay one recorded day TWICE and compare
 *
 * Universe and ban = the dated F&O eligibility snapshot data/fo-eligibility/<day>.json (newest ≤ day).
 * Dhan calls go through dhan-history (shared paced lane + daily counter). Replay bars are cached under
 * data/early915/replay/ so a second run makes 0 calls. --c1 adds the historical futures 5-min OI check
 * (C1); C2/C3 need the live option chain and are marked "not available in replay".
 */
const fs = require('fs');
const path = require('path');
const R = require('../early915/rules');
const L = require('../early915/levels');
const { replay } = require('../early915/engine');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'data', 'early915');
const SCRIP = path.join(ROOT, 'data', 'dhan', 'api-scrip-master-detailed.csv');
const { readJsonSync } = require("../safe-write");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };

function eligibility(day) {
  const d = path.join(ROOT, 'data', 'fo-eligibility');
  const f = fs.readdirSync(d).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x) && x.slice(0, 10) <= day).sort().pop();
  if (!f) throw new Error('no dated F&O eligibility snapshot on or before ' + day);
  const j = readJsonSync(path.join(d, f), { fallback: null });
  if (!j || typeof j.symbols !== 'object') throw new Error('eligibility snapshot unreadable: ' + f);
  return { file: f, symbols: Object.keys(j.symbols || {}).sort(), banned: Array.isArray(j.banned) ? j.banned : [] };
}

function isHoliday(day) { try { return require('../market-calendar').isHoliday(day); } catch (_) { return false; } }
function ivClose(day) { const j = readJsonSync(path.join(DIR, `iv-close-${day}.json`), { fallback: null }); return j && j.iv && typeof j.iv === 'object' ? j.iv : null; }

async function levels(day) {
  const el = eligibility(day);
  const hist = new (require('../dhan-history'))({});
  hist.noUpstoxFallback = true;
  const doc = await L.build(day, { hist, universe: async () => el.symbols, banList: async () => ({ ok: true, symbols: el.banned }), ivClose, isHoliday, scripCsv: SCRIP, log: console.log, cacheDir: path.join(DIR, 'm1'), bhavDir: path.join(ROOT, 'bt-data', 'bhav-equity') });
  doc.universeSource = el.file;
  L.save(DIR, doc);
  console.log(JSON.stringify({ day, built: doc.built, universe: doc.universe, failed: doc.failed, banned: doc.banned, approxDhanCalls: doc.approxDhanCalls, file: L.file(DIR, day) }));
  return doc;
}

async function dayBars(day, syms) {
  const f = path.join(DIR, 'replay', `bars-${day}.json`);
  let cache = {};
  const held = readJsonSync(f, { fallback: null });
  if (held && typeof held === 'object') cache = held;   // first run → no file
  const hist = new (require('../dhan-history'))({});
  hist.noUpstoxFallback = true;
  let calls = 0;
  for (const s of syms) {
    if (cache[s]) continue;
    try {
      const rows = await hist.intraday(s, { interval: '1', from: day, to: day });
      calls++;
      cache[s] = rows.map((b) => ({ t: b.ts, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume }))
        .filter((b) => R.istMinute(b.t) >= R.OPEN_MIN && R.istMinute(b.t) <= 9 * 60 + 29);
    } catch (e) { cache[s] = { error: e.message }; }
  }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(cache));
  return { bars: Object.fromEntries(Object.entries(cache).filter(([, v]) => Array.isArray(v))), errors: Object.entries(cache).filter(([, v]) => !Array.isArray(v)).length, calls };
}

async function c1For(day, lvRows, rows) {
  const hist = new (require('../dhan-history'))({});
  const out = {};
  for (const r of rows.filter((x) => x.candidate)) {
    const lv = lvRows[r.symbol];
    if (!lv.futures) { out[r.symbol] = { C1: { pass: false, why: 'C1 futures contract unknown' } }; continue; }
    try {
      const b = await hist.intraday({ symbol: r.symbol, securityId: String(lv.futures.securityId), segment: 'NSE_FNO', instrument: 'FUTSTK' }, { interval: '5', from: day, to: day, oi: true });
      const slots = [0, 5, 10].map((k) => R.istMs(day, R.OPEN_MIN + k));
      out[r.symbol] = { C1: R.futuresCheck(b.filter((x) => slots.includes(x.ts)).map((x) => ({ t: x.ts, c: x.close, oi: x.oi })), r.side) };
    } catch (e) { out[r.symbol] = { C1: { pass: false, why: `C1 read failed: ${e.message}` } }; }
    out[r.symbol].C2 = { pass: false, why: 'C2 live option chain not available in replay' };
    out[r.symbol].C3 = { pass: false, why: 'C3 needs live ATM IV (not available in replay)' };
  }
  return out;
}

async function doReplay(day) {
  const held = L.load(DIR, day);
  const lv = held && held.built > 0 ? held : await levels(day);
  const syms = Object.keys(lv.rows).sort();
  const { bars, errors, calls } = await dayBars(day, syms);
  let confirms = {};
  const first = replay(day, lv.rows, bars, {});
  if (process.argv.includes('--c1')) confirms = await c1For(day, lv.rows, first);
  const a = replay(day, lv.rows, bars, confirms), b = replay(day, lv.rows, bars, confirms);
  const same = JSON.stringify(a) === JSON.stringify(b);
  const cands = a.filter((r) => r.candidate);
  const out = {
    day, universe: syms.length, withBars: Object.keys(bars).length, barErrors: errors, dhanCalls: calls, identicalTwice: same,
    candidates: cands.length, watch: a.filter((r) => r.result.startsWith('WATCH ')).length,
    top: a.slice(0, 5).map((r) => ({ symbol: r.symbol, result: r.result, side: r.side, score: r.score, A: Object.entries(r.checks || {}).map(([k, v]) => `${k}${v ? '✓' : '✗'}`).join(' '), tabs: r.tabCount, chg: r.chgPct, rvol: r.rvol, C1: confirms[r.symbol] ? confirms[r.symbol].C1.intervals || confirms[r.symbol].C1.why : null, firstCandidateAt: r.firstCandidateAt, reasons: r.reasons.slice(0, 3) })),
    failCounts: Object.fromEntries(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'].map((k) => [k, a.filter((r) => r.checks && r.checks[k] === false).length])),
  };
  fs.mkdirSync(path.join(DIR, 'replay'), { recursive: true });
  fs.writeFileSync(path.join(DIR, 'replay', `result-${day}.json`), JSON.stringify({ ...out, rows: a }, null, 1));
  console.log(JSON.stringify(out, null, 1));
}

(async () => {
  const cmd = process.argv[2], day = arg('--day');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw new Error('usage: early915.js levels|replay --day YYYY-MM-DD');
  if (cmd === 'levels') await levels(day);
  else if (cmd === 'replay') await doReplay(day);
  else throw new Error('unknown command ' + cmd);
})().catch((e) => { console.error('[early915]', e.message); process.exit(1); });
