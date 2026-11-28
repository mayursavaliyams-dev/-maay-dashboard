#!/usr/bin/env node
'use strict';
/**
 * tools/rss-seed-aliases.js — seed config/symbol-aliases.json for the RSS matcher from the Dhan scrip master
 * (NSE EQUITY rows: SYMBOL_NAME "TITAN COMPANY LIMITED" → "Titan Company", DISPLAY_NAME "Titan") for every F&O stock.
 * Existing owner entries are kept (merged, never removed). Offline, 0 network.
 *   node tools/rss-seed-aliases.js [--write]
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'config', 'symbol-aliases.json');
const GENERIC = /^(india|indian|bank|power|finance|financial|services|industries|energy|motors|steel|the|and|of|ltd|limited|corporation|company|enterprises|technologies|international|life|gas|oil|cement|capital|global|infra)$/i;
const title = (s) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Of|And|The)\b/g, (m) => m.toLowerCase());
const fo = new Set(require('../contract-name').foStocks().map((x) => x.symbol));
const csv = fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'api-scrip-master-detailed.csv'), 'utf8').split(/\r?\n/);
const seed = {};
for (const l of csv) {
  if (!l.startsWith('NSE,E,')) continue;
  const c = l.split(',');
  if (c[4] !== 'EQUITY' || !fo.has(c[6])) continue;
  const names = new Set();
  const full = title(String(c[7] || '').replace(/\b(LIMITED|LTD\.?)\s*$/i, '').trim());
  if (full && full.length >= 4 && !GENERIC.test(full)) names.add(full);
  const disp = String(c[8] || '').trim();
  if (disp && disp.length >= 4 && !GENERIC.test(disp) && disp.toUpperCase() !== c[6]) names.add(disp);
  if (names.size) seed[c[6]] = [...names];
}
let cur = {};
try { cur = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
const merged = { _doc: 'RSS symbol aliases (rss-feeds). Seeded from the Dhan scrip master names by tools/rss-seed-aliases.js; owner may add names. Whole-word match; generic words ignored.' };
for (const s of [...new Set([...Object.keys(cur).filter((k) => k !== '_doc'), ...Object.keys(seed)])].sort()) merged[s] = [...new Set([...(cur[s] || []), ...(seed[s] || [])])];
console.log(JSON.stringify({ foStocks: fo.size, seeded: Object.keys(seed).length, total: Object.keys(merged).length - 1, sample: { TITAN: merged.TITAN, SBIN: merged.SBIN } }));
if (process.argv.includes('--write')) { fs.writeFileSync(OUT, JSON.stringify(merged, null, 1) + '\n'); console.log('written', path.relative(ROOT, OUT)); }
