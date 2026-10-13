#!/usr/bin/env node
'use strict';
/**
 * tools/running-strikes-replay.js — replay a saved session through running-strikes.js (docs/255 §5).
 *
 *   node tools/running-strikes-replay.js [--day 2026-10-13] [--top 15]
 *
 * Reads data/ema-scanner/ws-bars/<day>-1m.jsonl.gz (the FINAL 1-min option bars ws-bars wrote that day) and scores
 * every contract at every closed 3-min boundary with now = the boundary — the same call the live module makes.
 * The file has NO OI, atp or bid/ask: flow is null, VWAP is computed from the bars, and liquidity is UNKNOWN, so every
 * score is capped at running.illiquid_cap (6). It shows how the trend part of the score behaves on real data; it cannot
 * produce H5 events (those need the live liquidity check). Read-only; no network.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const RS = require('../running-strikes');
const OC = require('../option-config');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const day = arg('--day', new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10));
const top = Number(arg('--top', 15));
const file = path.join(__dirname, '..', 'data', 'ema-scanner', 'ws-bars', `${day}-1m.jsonl.gz`);
if (!fs.existsSync(file)) { console.error(`no ${path.relative(process.cwd(), file)} — ws-bars writes it during the session`); process.exit(2); }

const cfg = OC.load().running;
const bars = new Map();
for (const line of zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').split('\n')) {
  if (!line.trim()) continue;
  const j = JSON.parse(line);
  for (const [k, b] of Object.entries(j.bars || {})) {
    if (!Array.isArray(b) || !(b[3] > 0)) continue;
    let a = bars.get(k); if (!a) { a = []; bars.set(k, a); }
    a.push({ t: j.t, state: 'FINAL', o: b[0], h: b[1], l: b[2], c: b[3], v: b[4] });
  }
}
const open = Date.parse(`${day}T09:15:00+05:30`);
const keys = [...bars.keys()];
const t0 = Date.now();
const dist = {}; let slots = 0; let best = [];
for (let m = cfg.tf_min; m <= 375; m += cfg.tf_min) {
  const now = open + m * 60e3;
  const input = keys.map((k) => { const [sym, type, strike, expiry] = k.split('|'); return { key: k, underlying: sym, optionType: type, strike: Number(strike), expiry: expiry || null, segment: expiry ? 'STOCK' : 'INDEX', contractName: k, bars: bars.get(k), src: 'ws-trades (replay)' }; });
  const out = RS.build(input, { now, cfg });
  slots++;
  for (const r of out.rows) { dist[r.runScore] = (dist[r.runScore] || 0) + 1; }
  best = best.concat(out.rows.filter((r) => r.rawPoints >= 7).map((r) => ({ at: new Date(now + 5.5 * 3600e3).toISOString().slice(11, 16), key: r.key, runScore: r.runScore, raw: r.rawPoints, x: r.multipleFromDayLow, r2: r.r2_30m, cont: r.continuity.ok })));
}
console.log(`${day}: ${keys.length} contracts, ${slots} closed ${cfg.tf_min}-min slots, ${Date.now() - t0} ms`);
console.log('runScore distribution (all slots × contracts; capped at', cfg.illiquid_cap, 'because the file has no bid/ask):');
console.log(Object.keys(dist).map(Number).sort((a, b) => a - b).map((k) => `${k}: ${dist[k]}`).join('  '));
console.log(`raw points ≥ 7 before the liquidity cap: ${best.length} slot-rows, ${new Set(best.map((b) => b.key)).size} contracts; first ${top}:`);
const firstOf = new Map(); for (const b of best) if (!firstOf.has(b.key)) firstOf.set(b.key, b);
for (const b of [...firstOf.values()].slice(0, top)) console.log(`  ${b.at}  ${b.key.padEnd(30)} raw ${b.raw}  shown ${b.runScore}  ${b.x}× from low  R² ${b.r2}  continuous ${b.cont}`);
