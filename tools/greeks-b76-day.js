#!/usr/bin/env node
'use strict';
/**
 * tools/greeks-b76-day.js — historical IV + Greeks (Black-76, greeks-b76.js) for ONE trading day from NSE's own F&O
 * bhavcopy held locally in bt-data/fo-bhav-raw/YYYY/MM/ (UDiFF or legacy). Futures give the forward; parity otherwise.
 * 0 network, research only, never touches the live greeks.
 *
 *   node tools/greeks-b76-day.js 2026-11-23 [--sym RELIANCE] [--stocks-only] [--out file.json]
 * Prints a summary (rows priced, forward sources, IV null count) and the ATM CE/PE of the nearest expiry per symbol.
 */
const fs = require('fs');
const path = require('path');
const G = require('../greeks-b76');
const { readZipEntries } = require('./nse-zip');

const ROOT = path.join(__dirname, '..');
const RAW = path.join(ROOT, 'bt-data', 'fo-bhav-raw');
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };

function fileFor(day) {
  const [Y, M, D] = day.split('-');
  const dir = path.join(RAW, Y, M);
  const ud = path.join(dir, `BhavCopy_NSE_FO_0_0_0_${Y}${M}${D}_F_0000.csv.zip`);
  const lg = path.join(dir, `fo${D}${MON[Number(M) - 1]}${Y}bhav.csv.zip`);
  return fs.existsSync(ud) ? ud : fs.existsSync(lg) ? lg : null;
}
const isoOf = (s) => { const x = new Date(s + ' UTC'); return isNaN(x) ? null : x.toISOString().slice(0, 10); };
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };

/** parse one bhavcopy CSV (either format) into greeks-b76 rows */
function parseBhav(text, day) {
  const lines = text.split(/\r?\n/); const head = lines[0].split(',');
  const rows = [];
  if (head[0] === 'TradDt') {
    const I = (n) => head.indexOf(n);
    const c4 = I('FinInstrmTp'), cs = I('TckrSymb'), cx = I('XpryDt'), ck = I('StrkPric'), co = I('OptnTp'), cc = I('ClsPric'), cst = I('SttlmPric'), cv = I('TtlTradgVol');
    const map = { STO: 'OPTSTK', IDO: 'OPTIDX', STF: 'FUTSTK', IDF: 'FUTIDX' };
    for (const l of lines.slice(1)) {
      const c = l.split(','); const ins = map[c[c4]]; if (!ins) continue;
      rows.push({ date: day, instrument: ins, symbol: c[cs], expiry: c[cx], strike: num(c[ck]), optionType: c[co] || null, close: num(c[cc]), settle: num(c[cst]), contracts: num(c[cv]) });
    }
  } else {
    for (const l of lines.slice(1)) {
      const c = l.split(','); if (!/^(OPT|FUT)(STK|IDX)$/.test(c[0])) continue;
      rows.push({ date: day, instrument: c[0], symbol: c[1], expiry: isoOf(c[2]), strike: num(c[3]), optionType: c[4], close: num(c[8]), settle: num(c[9]), contracts: num(c[10]) });
    }
  }
  return rows;
}

function run(day) {
  const f = fileFor(day);
  if (!f) return { ok: false, error: `no local F&O bhavcopy for ${day} in bt-data/fo-bhav-raw` };
  const text = readZipEntries(fs.readFileSync(f))[0].data.toString('utf8');
  let rows = parseBhav(text, day);
  if (args.includes('--stocks-only')) rows = rows.filter((x) => x.instrument.endsWith('STK'));
  if (opt('--sym')) rows = rows.filter((x) => x.symbol === opt('--sym').toUpperCase());
  const g = G.computeGreeks(rows);
  const src = {}; let ivNull = 0;
  for (const x of g) { src[x.forwardSource] = (src[x.forwardSource] || 0) + 1; if (x.iv == null) ivNull++; }
  /* ATM of the nearest expiry per symbol */
  const atm = new Map();
  for (const x of g) {
    const k = x.symbol; const cur = atm.get(k);
    if (!cur || x.expiry < cur.expiry || (x.expiry === cur.expiry && Math.abs(x.strike - x.forward) < Math.abs(cur.strike - cur.forward))) atm.set(k, { expiry: x.expiry, strike: x.strike, forward: x.forward });
  }
  const atmRows = g.filter((x) => { const a = atm.get(x.symbol); return a && a.expiry === x.expiry && a.strike === x.strike; });
  return { ok: true, day, file: path.relative(ROOT, f), optionRowsIn: rows.filter((x) => x.instrument.startsWith('OPT')).length, priced: g.length, forwardSource: src, ivNull, rate: G.repoRate(day), atm: atmRows, all: g };
}

if (require.main === module) {
  const day = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
  if (!day || args.includes('--help')) { console.log('usage: node tools/greeks-b76-day.js YYYY-MM-DD [--sym SYMBOL] [--stocks-only] [--out file.json]'); process.exit(day ? 0 : 1); }
  const r = run(day);
  if (!r.ok) { console.error(r.error); process.exit(1); }
  if (opt('--out')) fs.writeFileSync(opt('--out'), JSON.stringify(r.all));
  const fmt = (v, d = 4) => (v == null ? '—' : Number(v).toFixed(d));
  console.log(`${r.day} ${r.file}: option rows ${r.optionRowsIn}, priced ${r.priced} (traded, T>0), forward ${JSON.stringify(r.forwardSource)}, IV null ${r.ivNull}, repo ${r.rate}`);
  for (const x of r.atm.slice(0, Number(opt('--show') || 12))) console.log(`  ${x.symbol.padEnd(11)} ${x.expiry} ${String(x.strike).padStart(8)} ${x.optionType} close ${fmt(x.close, 2)} fwd ${fmt(x.forward, 2)}(${x.forwardSource}) iv ${fmt(x.iv)} Δ ${fmt(x.delta)} Γ ${fmt(x.gamma, 6)} Θ/day ${fmt(x.theta)} vega ${fmt(x.vega)}`);
}

module.exports = { run, parseBhav, fileFor };
