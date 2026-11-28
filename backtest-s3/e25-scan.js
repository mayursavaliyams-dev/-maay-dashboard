#!/usr/bin/env node
'use strict';
/* E25 step 2 (PREREG reports/s3/E25-PREREG.md): per day, stream the tick archive once, keep ltp paths only for ids of mappable
   2940 alerts (milestone / cand2x / cand5x), measure per alert fallMin / hit50 / min-to-hit50. Resumable: data-s3/e25/ckpt.json
   after every finished day. Offline, 0 Dhan.  node backtest-s3/e25-scan.js --budget-sec 300
   NOTE: random control + per-rule table (buy-window.json) are step 3 (e25-report, not written yet). */
const fs = require('fs'), path = require('path'), zlib = require('zlib'), readline = require('readline');
const { buildMap, ruleOf, ckey } = require('./e25-map');
const ROOT = path.join(__dirname, '..'), RULES = new Set(['milestone', 'cand2x', 'cand5x']), MIN = 60000;

// ticks: [{t, ltp}] sorted by t; P0 event price; T0 event ms; endT session end ms
function measure(P0, T0, ticks, endT) {
  let fall = null, hit = null, seen = 0;
  for (const k of ticks) {
    if (k.t <= T0 || k.t > endT || !(k.ltp > 0)) continue; seen++;
    if (fall === null && k.ltp < P0) fall = (k.t - T0) / MIN;
    if (hit === null && k.ltp >= 1.5 * P0) hit = (k.t - T0) / MIN;
    if (fall !== null && hit !== null) break;
  }
  return { ticksAfter: seen, fallMin: fall, neverFell: seen > 0 && fall === null, hit50: hit !== null, hit50Min: hit };
}
const endOf = (day) => Date.parse(day + 'T10:00:00Z'); // 15:30 IST

async function scanDay(day) {
  const alerts = fs.readFileSync(path.join(ROOT, 'data', 'alerts-engine', `alerts-${day}.jsonl`), 'utf8').split('\n').map((l) => { try { return JSON.parse(l); } catch (e) { return null; } });
  const map = buildMap(fs.readFileSync(path.join(ROOT, 'data', 'subscriptions', `${day}-plan.jsonl`), 'utf8').split('\n'));
  const todo = [];
  for (const a of alerts) {
    if (!a || !RULES.has(a.rule)) continue; const p = typeof a.price === 'number' ? a.price : a.fields && a.fields.premium, k = map.get(ckey(a.contract));
    if (p > 0 && k && k !== 'CONFLICT') todo.push({ id: a.id, rule: ruleOf(a), key: k, P0: p, T0: a.at });
  }
  const want = new Map(); for (const x of todo) { const [seg, id] = x.key.split(':'); const m = (want.get(seg) || new Map()); m.set(Number(id), Math.min(m.get(Number(id)) || Infinity, x.T0)); want.set(seg, m); }
  const ticks = new Map(), TD = path.join(ROOT, 'data', 'ticks', day), bad = [];
  for (const f of fs.readdirSync(TD).filter((x) => /^(NSE_FNO|BSE_FNO)-\d\d(-p\d+)?\.jsonl\.gz$/.test(x)).sort()) {
    const seg = f.split('-')[0], ids = want.get(seg); if (!ids) continue;
    const gz = fs.createReadStream(path.join(TD, f)).pipe(zlib.createGunzip()); let broken = false; gz.on('error', () => { broken = true; });
    const rl = readline.createInterface({ input: gz, crlfDelay: Infinity });
    try { for await (const l of rl) { const i = l.indexOf('"id":'); if (i < 0) continue; const id = parseInt(l.slice(i + 5), 10), t0 = ids.get(id); if (t0 === undefined) continue; let j; try { j = JSON.parse(l); } catch (e) { continue; } if (j.t <= t0) continue; const k = seg + ':' + id; (ticks.get(k) || ticks.set(k, []).get(k)).push({ t: j.t, ltp: j.ltp }); } } catch (e) { broken = true; }
    if (broken) bad.push(f);
  }
  for (const v of ticks.values()) v.sort((a, b) => a.t - b.t);
  return { day, truncatedFiles: bad, rows: todo.map((x) => ({ id: x.id, rule: x.rule, key: x.key, P0: x.P0, T0: x.T0, ...measure(x.P0, x.T0, ticks.get(x.key) || [], endOf(day)) })) };
}
async function main() {
  const a = process.argv.slice(2), bi = a.indexOf('--budget-sec'), BUDGET = (bi >= 0 ? Number(a[bi + 1]) : 0) * 1000, T0 = Date.now();
  const CK = path.join(ROOT, 'data-s3', 'e25', 'ckpt.json'); let ck = { days: {} }; try { ck = JSON.parse(fs.readFileSync(CK, 'utf8')); } catch (e) { /* fresh */ }
  const days = fs.readdirSync(path.join(ROOT, 'data', 'alerts-engine')).map((f) => (f.match(/^alerts-(\d{4}-\d\d-\d\d)\.jsonl$/) || [])[1]).filter(Boolean)
    .filter((d) => d < new Date(Date.now() + 330 * MIN).toISOString().slice(0, 10)) // never today's live tick folder
    .filter((d) => fs.existsSync(path.join(ROOT, 'data', 'ticks', d)) && fs.existsSync(path.join(ROOT, 'data', 'subscriptions', d + '-plan.jsonl'))).sort();
  for (const d of days) {
    if (ck.days[d]) continue; if (BUDGET && Date.now() - T0 > BUDGET) { console.log('BUDGET STOP'); break; }
    const r = await scanDay(d); ck.days[d] = r; fs.mkdirSync(path.dirname(CK), { recursive: true }); fs.writeFileSync(CK, JSON.stringify(ck));
    console.log('day', d, 'alerts', r.rows.length, 'withTicks', r.rows.filter((x) => x.ticksAfter > 0).length, 'truncated', r.truncatedFiles.length, Math.round((Date.now() - T0) / 1000) + 's');
  }
  console.log('SCANNED', Object.keys(ck.days).length + '/' + days.length);
}
if (require.main === module) main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
module.exports = { measure };
