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
const ID = { NIFTY: 13, BANKNIFTY: 25, FINNIFTY: 27, MIDCPNIFTY: 442, SENSEX: 51 };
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
    const body = { exchangeSegment: t.sym === 'SENSEX' ? 'BSE_FNO' : 'NSE_FNO', interval: '1', securityId: String(ID[t.sym]), instrument: 'OPTIDX', expiryFlag: t.flag, expiryCode: 1,
      strike: label(t.off), drvOptionType: t.type === 'CE' ? 'CALL' : 'PUT', requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'oi', 'spot', 'strike'], fromDate: t.from, toDate: t.to };
    const r = await S.post('/v2/charts/rollingoption', body, { key: `s3|ro1|${t.sym}|${t.type}|${t.off}|${t.from}`, sym: t.sym });
    if (!r.ok) {
      st.failed++; console.log(`  ${t.sym} ${t.type} ${label(t.off)} ${t.from} FAILED ${r.status} ${String(r.error).slice(0, 100)}`);
      if (r.status === 429 || r.rate || /805|RATE/i.test(String(r.error))) { console.log('  rate limit → back off 60 s'); await new Promise((z) => setTimeout(z, 60000)); }
      continue;
    }
    const d = r.json && r.json.data && (t.type === 'CE' ? r.json.data.ce : r.json.data.pe);
    const ts = (d && d.timestamp) || [];
    const z = { bars: ts.length, t: ts, o: d ? d.open : [], h: d ? d.high : [], l: d ? d.low : [], c: d ? d.close : [], v: d ? d.volume : [], oi: d ? d.oi : [], iv: d ? d.iv : [], spot: d ? d.spot : [], strike: d ? d.strike : [] };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', zlib.gzipSync(JSON.stringify({ ...t, fetchedAt: new Date().toISOString(), ...z }))); fs.renameSync(file + '.tmp', file);
    if (z.bars) { st.ok++; st.bars += z.bars; } else st.empty++;
    if ((st.ok + st.empty) % 50 === 0) console.log(`  progress ${JSON.stringify(st)} at ${t.sym} ${t.from}`);
  }
  console.log('FINAL', JSON.stringify(st));
}
if (require.main === module) main().catch((e) => {
  if (e && (e.code === 'S3_STOP' || e.code === 'STOP')) { console.log('STOP:', e.message, '— resumes from the stored files next run'); return; }
  console.error(e); process.exitCode = 1;
});
module.exports = { planTasks, tierOf, fileOf, flagOf, ID, FROM, OFFSETS };
