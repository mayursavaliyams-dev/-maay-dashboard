#!/usr/bin/env node
'use strict';
/**
 * tools/a12-timeframes.js — PLAN-B option C (APPROVALS A12, TASKS T65). Paper / research only. 0 Dhan calls.
 *
 * The simulation itself is bt-phase4.js with PHASE4_TF=15 | 60 (env-flagged; unset = the original 5-min code, proven
 * byte-identical on NIFTY + RELIANCE against bt-data/phase4/out-2026-10-11-confirm). Run (≤ 4 jobs, live bot on the PC):
 *   PHASE4_TF=15 PHASE4_FROM=2026-03-10 PHASE4_OUT=<ROOT>/bt-data/phase4/a12/out-tf15 node bt-phase4-run.js run --jobs 4
 *   PHASE4_TF=60 …                                       PHASE4_OUT=<ROOT>/bt-data/phase4/a12/out-tf60 …
 * Then:
 *   node tools/a12-timeframes.js eval        OOS statistics + gate per family for both timeframes → bt-data/phase4/a12/result-a12.json
 *   node tools/a12-timeframes.js carry       0-call check: how many OOS trades' contracts are in the cache on the next 1-3 sessions
 *                                            (the data a 1-3 day hold would need) → the fetch plan
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const A12D = path.join(ROOT, 'bt-data', 'phase4', 'a12');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function load(dir) {
  const H = require(path.join(ROOT, 'bt-phase4.js'));
  const nb = H.STUDY.b0Draws;
  const trades = [], b0 = [], errors = [], excluded = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz'))) {
    const r = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))));
    if (r.error) { errors.push(r.sym); continue; }
    if (r.excluded) { excluded.push(r.sym); continue; }
    if (r.b0.length === r.trades.length * nb) r.trades.forEach((t, i) => { t.b0Net = r.b0.slice(i * nb, i * nb + nb).map((b) => (isNum(b.netRs) ? b.netRs : null)); });
    for (const t of r.trades) { t.fold = H.foldOf(t.day); trades.push(t); }
    for (const b of r.b0) { b.fold = H.foldOf(b.day); b0.push(b); }
  }
  return { trades, b0, errors, excluded };
}

function evalAll() {
  const RUN = require(path.join(ROOT, 'bt-phase4-run.js'));
  const H = require(path.join(ROOT, 'bt-phase4.js'));
  const { evaluate } = require(path.join(ROOT, 'tools', 'a8-liquid25.js'));
  const out = { generatedAt: new Date().toISOString(), note: 'A12: same families on CLOSED 15-/60-min candles, same-day square-off 15:15 (pre-registered in reports/a8-a12-2026-10-11.md §0)', tf: {} };
  for (const tf of [15, 60]) {
    const dir = path.join(A12D, `out-tf${tf}`);
    if (!fs.existsSync(dir)) { out.tf[tf] = { missing: true }; continue; }
    const L = load(dir);
    const e = evaluate(L.trades, L.b0, RUN, H);
    const idx = evaluate(L.trades.filter((t) => t.kind === 'index'), L.b0.filter((b) => b.kind === 'index'), RUN, H);
    out.tf[tf] = { underlyings: { errors: L.errors, excluded: L.excluded }, ...e,
      indexOnlyContext: Object.fromEntries(Object.entries(idx.families).map(([k, f]) => [k, { n: f.oos.n, pf: f.oos.pf }])) };
    console.log(`TF ${tf}: ` + JSON.stringify(Object.fromEntries(Object.entries(e.families).map(([k, f]) => [k, [f.oos.n, f.oos.winPct, f.oos.pf, f.b0.pf, f.vsRandom.pct, f.decision]]))));
  }
  fs.writeFileSync(path.join(A12D, 'result-a12.json'), JSON.stringify(out, null, 1) + '\n');
}

/** 0 calls: for every OOS trade (TF 60 run), is the SAME contract (type, strike) in the cache on the next 1, 2, 3 sessions before its expiry? */
function carry() {
  const DATA = require(path.join(ROOT, 'bt-phase4-data.js'));
  const dir = path.join(A12D, 'out-tf60');
  const L = load(dir);
  const T = L.trades.filter((t) => t.fold > 0 && t.sim && !t.sim.skipped && t.family !== 'F7');
  const bySym = new Map(); for (const t of T) { if (!bySym.has(t.sym)) bySym.set(t.sym, []); bySym.get(t.sym).push(t); }
  const res = { trades: T.length, hold: { 1: { need: 0, have: 0 }, 2: { need: 0, have: 0 }, 3: { need: 0, have: 0 } }, expiresBefore: { 1: 0, 2: 0, 3: 0 }, missingContractDays: { stock: 0, index: 0 }, missingKeys: new Set() };
  for (const [sym, list] of bySym) {
    const opt = DATA.loadOptions(sym);
    for (const t of list) {
      let d = t.day;
      for (let h = 1; h <= 3; h++) {
        d = DATA.nextDay(d); if (!d) break;
        if (t.expiry && d > t.expiry) { res.expiresBefore[h]++; break; }
        res.hold[h].need++;
        const D = opt.days.get(d); const bars = D ? D.legs.get(`${t.type}|${t.strike}`) : null;
        if (bars && bars.length >= 40) res.hold[h].have++;
        else { res.missingContractDays[t.kind]++; res.missingKeys.add(`${sym}|${t.type}|${t.strike}|${t.expiry}|${d}`); }
      }
    }
  }
  res.uniqueMissingContractDays = res.missingKeys.size; delete res.missingKeys;
  fs.writeFileSync(path.join(A12D, 'carry-a12.json'), JSON.stringify(res, null, 1) + '\n');
  console.log(JSON.stringify(res, null, 1));
}

if (require.main === module) {
  const c = process.argv[2];
  if (c === 'eval') evalAll(); else if (c === 'carry') carry(); else console.log('usage: node tools/a12-timeframes.js eval|carry');
}
