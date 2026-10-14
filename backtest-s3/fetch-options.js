#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/fetch-options.js — STRATEGY-S3 v1 §1/§7 option premiums: Dhan /v2/charts/rollingoption, 1-min, nearest
 * expiry (expiryCode 1), strikes ATM−3 … ATM+3, CE and PE, one calendar month per request (30-day 1-min window measured
 * OK 2026-10-13: 7,886 bars, 12 s). The WEEK/MONTH flag follows the instrument's expiry calendar in the NSE F&O
 * bhavcopy (weekly → monthly change splits a month); SENSEX is not in the NSE bhavcopy → WEEK (its weekly series),
 * an empty answer is stored and shown, never guessed around.
 *
 * Resume-safe: data-s3/ro1/<SYM>/<CE|PE>_<off>_<from>_<to>.json.gz per request (empty answers stored too).
 * All calls through backtest-s3/dhan-s3.js (16:00–08:00 IST, ≤ 15,000 S3 calls per night).
 *
 *   node backtest-s3/fetch-options.js index [--part 0/2] [--sym NIFTY] [--dry]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const S = require('./dhan-s3.js');
const D = require('./data.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data-s3', 'ro1');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DRY = args.includes('--dry');
/* --stop-at HH:MM (IST): start no new request after it — a foreground chunk of a scheduled run ends cleanly */
const STOP_AT = opt('--stop-at', null);
const ID ={ NIFTY: 13, BANKNIFTY: 25, FINNIFTY: 27, MIDCPNIFTY: 442, SENSEX: 51 };
/* first month worth asking: the underlying 1-min starts (measured 2026-10-13) — no signal can exist before it */
const FROM = { NIFTY: '2020-07', BANKNIFTY: '2021-06', FINNIFTY: '2021-06', MIDCPNIFTY: '2021-12', SENSEX: '2021-06' };
const TO = opt('--to', '2026-10');
const OFFSETS = [-3, -2, -1, 0, 1, 2, 3];
const label = (k) => (k === 0 ? 'ATM' : k > 0 ? `ATM+${k}` : `ATM${k}`);

function months(a, b) { const out = []; let [y, m] = a.split('-').map(Number); const [yb, mb] = b.split('-').map(Number); while (y < yb || (y === yb && m <= mb)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } } return out; }
const lastDay = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

/** weekly/monthly per day from the bhavcopy expiry list: the nearest expiry ≥ day and the gap to the next one */
function flagOf(sym, EXP) {
  if (sym === 'SENSEX') return () => 'WEEK';
  const ex = EXP.index.get(sym) || [];
  /* weekly = the month of the nearest expiry lists ≥ 3 expiries (Dec 2024 BANKNIFTY lists 12-24 and 12-26: monthly) */
  return (day) => { const e = ex.find((x) => x >= day); if (!e) return 'MONTH'; return ex.filter((x) => x.slice(0, 7) === e.slice(0, 7)).length >= 3 ? 'WEEK' : 'MONTH'; };
}
/** month window(s), split where the flag changes */
function windowsFor(sym, ym, flag) {
  const a = `${ym}-01`, b = lastDay(ym); const out = []; let cur = null;
  for (let t = Date.parse(a); t <= Date.parse(b); t += 86400e3) {
    const d = new Date(t).toISOString().slice(0, 10), f = flag(d);
    if (!cur || cur.flag !== f) { if (cur) out.push(cur); cur = { from: d, to: d, flag: f }; } else cur.to = d;
  }
  if (cur) out.push(cur); return out;
}

/* owner order 2026-10-13 17:xx — priority: tier 1 NIFTY + BANKNIFTY at ATM, ATM±1 (CE/PE); tier 2 FINNIFTY / MIDCPNIFTY /
   SENSEX at ATM, ATM±1; tier 3 every instrument at ATM±2, ±3. Inside a tier: oldest month first. */
const tierOf = (t) => (Math.abs(t.off) > 1 ? 3 : t.sym === 'NIFTY' || t.sym === 'BANKNIFTY' ? 1 : 2);
function planTasks(syms, EXP) {
  const tasks = [];
  for (const sym of syms) {
    const flag = flagOf(sym, EXP);
    for (const ym of months(FROM[sym], TO)) for (const w of windowsFor(sym, ym, flag)) for (const type of ['CE', 'PE']) for (const off of OFFSETS) tasks.push({ sym, type, off, ...w });
  }
  return tasks.map((t, i) => ({ t, i })).sort((a, b) => tierOf(a.t) - tierOf(b.t) || (a.t.from < b.t.from ? -1 : a.t.from > b.t.from ? 1 : a.i - b.i)).map((x) => ({ ...x.t, tier: tierOf(x.t) }));
}
const fileOf = (t) => path.join(OUT, t.sym, `${t.type}_${t.off}_${t.from}_${t.to}.json.gz`);

/** answer → stored arrays (CE or PE side); pure (tested) */
function sideOf(json, type) {
  const d = json && json.data && (type === 'CE' ? json.data.ce : json.data.pe);
  const ts = (d && d.timestamp) || [];
  return { bars: ts.length, t: ts, o: d ? d.open : [], h: d ? d.high : [], l: d ? d.low : [], c: d ? d.close : [], v: d ? d.volume : [], oi: d ? d.oi : [], iv: d ? d.iv : [], spot: d ? d.spot : [], strike: d ? d.strike : [] };
}
/** two consecutive half-window answers → one window, minutes in order, a minute in both kept once; pure (tested) */
function joinSides(a, b) {
  const K = ['t', 'o', 'h', 'l', 'c', 'v', 'oi', 'iv', 'spot', 'strike'];
  const z = Object.fromEntries(K.map((k) => [k, (a[k] || []).slice()]));
  const last = a.t.length ? a.t[a.t.length - 1] : -Infinity;
  b.t.forEach((x, i) => { if (x > last) for (const k of K) z[k].push((b[k] || [])[i]); });
  return { bars: z.t.length, ...z };
}
/** a month window → its two halves (1st–15th, 16th–end); one window if it cannot be cut; pure (tested) */
function halves(from, to) {
  const mid = `${from.slice(0, 8)}15`;
  if (mid <= from || mid >= to) return [[from, to]];
  return [[from, mid], [new Date(Date.parse(mid) + 86400e3).toISOString().slice(0, 10), to]];
}

/** a window → consecutive pieces of at most n calendar days, pieces that are only Saturday/Sunday dropped; pure (tested) */
function pieces(from, to, n) {
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10), wd = (ms) => new Date(ms).getUTCDay();
  const out = []; const end = Date.parse(to);
  for (let a = Date.parse(from); a <= end;) {
    const b = Math.min(end, a + (n - 1) * 86400e3);
    let trading = false; for (let x = a; x <= b; x += 86400e3) if (wd(x) !== 0 && wd(x) !== 6) trading = true;
    if (trading) out.push([iso(a), iso(b)]);
    a = b + 86400e3;
  }
  return out;
}

async function main() {
  const syms = opt('--sym', null) ? [opt('--sym')] : Object.keys(ID);
  const [pi, pn] = (opt('--part', '0/1')).split('/').map(Number);
  S.init(`ro-${pi}`);
  const EXP = D.expiries();
  const tasks = planTasks(syms, EXP);
  const mine = tasks.filter((_, i) => i % pn === pi);
  const st = { tasks: mine.length, skipped: 0, ok: 0, empty: 0, failed: 0, bars: 0 };
  console.log(`part ${pi}/${pn}: ${mine.length} of ${tasks.length} requests`);
  for (const t of mine) {
    const file = fileOf(t);
    if (fs.existsSync(file)) { st.skipped++; continue; }
    if (DRY) continue;
    if (S.pastStopAt(STOP_AT)) { st.stoppedAt = STOP_AT; console.log(`STOP-AT ${STOP_AT} IST reached — resumes from the stored files next run`); break; }
    const ask = (a, b) => S.post('/v2/charts/rollingoption', { exchangeSegment: t.sym === 'SENSEX' ? 'BSE_FNO' : 'NSE_FNO', interval: '1', securityId: String(ID[t.sym]), instrument: 'OPTIDX', expiryFlag: t.flag, expiryCode: 1,
      strike: label(t.off), drvOptionType: t.type === 'CE' ? 'CALL' : 'PUT', requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'oi', 'spot', 'strike'], fromDate: a, toDate: b }, { key: `s3|ro1|${t.sym}|${t.type}|${t.off}|${a}`, sym: t.sym });
    let r = await ask(t.from, t.to), z = null, split = null;
    /* 504 = Dhan's 30 s gateway timeout on a whole month (MEASURED 2026-10-13 21:28, probe-504.js: NIFTY CE ATM 2026-03
       month 504 at 30.1 s; its halves 200 in 3.7 s + 12.4 s, 3,375 + 3,746 bars) → ask the two halves, store one file */
    /* 23:3x: the halves mostly 504 too (5 of ~340 recovered in the 23:17 pass). probe-504 --windows, NIFTY CE ATM-1
       2025-10: 1–15 504 at 30.2 s, 1–7 200 in 3.2 s, 8–15 504, 8–10 200 in 11.8 s, 13–15 200 in 21.2 s → Dhan's time
       grows with the trading days asked and varies → ask 3-calendar-day pieces; a piece that still 504s → single days */
    if (!r.ok && r.status === 504 && pieces(t.from, t.to, 3).length > 1) {
      const parts = [], used = [];
      for (const [a, b] of pieces(t.from, t.to, 3)) {
        const p = await ask(a, b);
        if (p.ok) { parts.push(sideOf(p.json, t.type)); used.push([a, b]); continue; }
        if (p.status !== 504 || a === b) { r = p; used.length = 0; break; }
        let bad = null;
        for (const [c] of pieces(a, b, 1)) { const q = await ask(c, c); if (!q.ok) { bad = q; break; } parts.push(sideOf(q.json, t.type)); used.push([c, c]); }
        if (bad) { r = bad; used.length = 0; break; }
      }
      if (used.length) { z = parts.reduce((x, y) => joinSides(x, y)); split = used; }
    } else if (r.ok) z = sideOf(r.json, t.type);
    if (!z) {
      st.failed++; console.log(`  ${t.sym} ${t.type} ${label(t.off)} ${t.from} FAILED ${r.status} ${String(r.error).slice(0, 100)}`);
      if (r.status === 429 || r.rate || /805|RATE/i.test(String(r.error))) { console.log('  rate limit → back off 60 s'); await new Promise((w) => setTimeout(w, 60000)); }
      continue;
    }
    if (split) { st.split = (st.split || 0) + 1; console.log(`  ${t.sym} ${t.type} ${label(t.off)} ${t.from} 504 → ${split.length} pieces OK, ${z.bars} bars`); }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', zlib.gzipSync(JSON.stringify({ ...t, fetchedAt: new Date().toISOString(), ...(split ? { split } : {}), ...z }))); fs.renameSync(file + '.tmp', file);
    if (z.bars) { st.ok++; st.bars += z.bars; } else st.empty++;
    if ((st.ok + st.empty) % 50 === 0) console.log(`  progress ${JSON.stringify(st)} at ${t.sym} ${t.from}`);
  }
  console.log('FINAL', JSON.stringify(st));
}
if (require.main === module) main().catch((e) => {
  if (e && (e.code === 'S3_STOP' || e.code === 'STOP')) { console.log('STOP:', e.message, '— resumes from the stored files next run'); return; }
  console.error(e); process.exitCode = 1;
});
module.exports = { planTasks, tierOf, fileOf, flagOf, sideOf, joinSides, halves, pieces, ID, FROM, OFFSETS };
