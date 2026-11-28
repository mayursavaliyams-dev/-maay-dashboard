#!/usr/bin/env node
'use strict';
/* E25 step 3b (PREREG reports/s3/E25-PREREG.md "Random control"): for every measured alert of data-s3/e25/ckpt.json on a CLEAN day
   (no truncated tick file), same contract + same day, entry at a random minute (seed 2501) between 09:20 and 15:00 IST.
   P0r = last tick ltp at or before the random time (no tick before -> UNMEASURED). Same measure() as step 2.
   Seed per day = 2501 XOR yyyymmdd so a resumed run draws identical times. Resumable: data-s3/e25/random-ckpt.json.
   Offline, 0 Dhan.  node backtest-s3/e25-random.js --budget-sec 300 */
const fs = require('fs'), path = require('path'), zlib = require('zlib'), readline = require('readline');
const { measure } = require('./e25-scan');
const ROOT = path.join(__dirname, '..'), MIN = 60000;
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const seedOf = (day) => 2501 ^ Number(day.replace(/-/g, ''));
// 09:20 IST = 03:50Z, 15:00 IST = 09:30Z; whole minutes
function randomTimes(day, count) {
  const r = mulberry32(seedOf(day)), lo = Date.parse(day + 'T03:50:00Z'), span = 340; // minutes 09:20..15:00
  const out = []; for (let i = 0; i < count; i++) out.push(lo + Math.floor(r() * (span + 1)) * MIN); return out;
}
function lastAtOrBefore(ticks, T) { let p = null; for (const k of ticks) { if (k.t > T) break; if (k.ltp > 0) p = k.ltp; } return p; }
const endOf = (day) => Date.parse(day + 'T10:00:00Z');

function controlRows(day, rows, ticksByKey) {
  const ts = randomTimes(day, rows.length);
  return rows.map((x, i) => {
    const tk = ticksByKey.get(x.key) || [], T = ts[i], P0 = lastAtOrBefore(tk, T);
    if (!(P0 > 0)) return { id: x.id, rule: x.rule, key: x.key, T, P0: null, unmeasured: 'NO_TICK_BEFORE_T', ticksAfter: 0 };
    return { id: x.id, rule: x.rule, key: x.key, T, P0, ...measure(P0, T, tk, endOf(day)) };
  });
}
async function loadTicks(day, keys) {
  const want = new Map(); for (const k of keys) { const [seg, id] = k.split(':'); (want.get(seg) || want.set(seg, new Set()).get(seg)).add(Number(id)); }
  const ticks = new Map(), TD = path.join(ROOT, 'data', 'ticks', day), bad = [];
  for (const f of fs.readdirSync(TD).filter((x) => /^(NSE_FNO|BSE_FNO)-\d\d(-p\d+)?\.jsonl\.gz$/.test(x)).sort()) {
    const seg = f.split('-')[0], ids = want.get(seg); if (!ids) continue;
    const gz = fs.createReadStream(path.join(TD, f)).pipe(zlib.createGunzip()); let broken = false; gz.on('error', () => { broken = true; });
    const rl = readline.createInterface({ input: gz, crlfDelay: Infinity });
    try { for await (const l of rl) { const i = l.indexOf('"id":'); if (i < 0) continue; const id = parseInt(l.slice(i + 5), 10); if (!ids.has(id)) continue; let j; try { j = JSON.parse(l); } catch (e) { continue; } const k = seg + ':' + id; (ticks.get(k) || ticks.set(k, []).get(k)).push({ t: j.t, ltp: j.ltp }); } } catch (e) { broken = true; }
    if (broken) bad.push(f);
  }
  for (const v of ticks.values()) v.sort((a, b) => a.t - b.t);
  return { ticks, bad };
}
async function main() {
  const a = process.argv.slice(2), bi = a.indexOf('--budget-sec'), BUDGET = (bi >= 0 ? Number(a[bi + 1]) : 0) * 1000, T0 = Date.now();
  const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'data-s3', 'e25', 'ckpt.json'), 'utf8'));
  const CK = path.join(ROOT, 'data-s3', 'e25', 'random-ckpt.json'); let ck = { seedBase: 2501, days: {} }; try { ck = JSON.parse(fs.readFileSync(CK, 'utf8')); } catch (e) { /* fresh */ }
  const days = Object.keys(src.days).filter((d) => !(src.days[d].truncatedFiles || []).length).sort();
  for (const d of days) {
    if (ck.days[d]) continue; if (BUDGET && Date.now() - T0 > BUDGET) { console.log('BUDGET STOP'); break; }
    const rows = src.days[d].rows.filter((r) => r.ticksAfter > 0), { ticks, bad } = await loadTicks(d, new Set(rows.map((r) => r.key)));
    ck.days[d] = { truncatedFiles: bad, rows: controlRows(d, rows, ticks) }; fs.writeFileSync(CK, JSON.stringify(ck));
    console.log('day', d, 'rows', rows.length, 'measured', ck.days[d].rows.filter((x) => x.ticksAfter > 0).length, Math.round((Date.now() - T0) / 1000) + 's');
  }
  console.log('RANDOM', Object.keys(ck.days).length + '/' + days.length);
}
if (require.main === module) main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
module.exports = { mulberry32, randomTimes, lastAtOrBefore, controlRows, seedOf };
